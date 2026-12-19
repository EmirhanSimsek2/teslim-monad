// SERVER ONLY — holds the funded relayer key. Never import from a client component.
import {
  createPublicClient,
  decodeErrorResult,
  decodeEventLog,
  defineChain,
  formatEther,
  http,
  type Hex,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { ABI, CHAIN_ID, CONTRACT } from "../config";

const RPC = process.env.MONAD_RPC_URL || "https://testnet-rpc.monad.xyz";
const RPC_FALLBACK = process.env.MONAD_RPC_URL_FALLBACK || "https://rpc.testnet.monad.xyz";
export const CONFIRM_GAS = BigInt(process.env.CONFIRM_GAS || 100_000);
export const CREATE_GAS = BigInt(process.env.CREATE_GAS || 200_000);

const chain = defineChain({
  id: CHAIN_ID,
  name: "Monad Testnet",
  nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const primary = createPublicClient({ chain, transport: http(RPC, { timeout: 15_000, retryCount: 0 }) });
const secondary = createPublicClient({ chain, transport: http(RPC_FALLBACK, { timeout: 4_000, retryCount: 0 }) });
export const publicClient = primary;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type RpcErr = { status?: number; cause?: { status?: number } };
/** JSON-RPC with 429 backoff; read-only calls may fall back to the secondary RPC. */
export async function rpc<T = unknown>(method: string, params: unknown[] = [], allowFallback = false): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (await primary.request({ method, params } as any)) as T;
    } catch (e) {
      const status = (e as RpcErr).status ?? (e as RpcErr).cause?.status;
      if (status === 429 && attempt < 6) {
        await sleep(120 * (attempt + 1));
        continue;
      }
      if (allowFallback && (status === 429 || status === undefined || status >= 500)) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        try { return (await secondary.request({ method, params } as any)) as T; } catch { /* fall through */ }
      }
      throw e;
    }
  }
}

// ---------- latest block cache (shared by every visitor → no 429s) ----------
export type CachedBlock = { number: string; hash: Hex; timestamp: number; fetchedAt: number };
let blockCache: CachedBlock | null = null;
let blockInflight: Promise<CachedBlock> | null = null;

export async function latestBlock(maxAgeMs = 250): Promise<CachedBlock> {
  if (blockCache && Date.now() - blockCache.fetchedAt < maxAgeMs) return blockCache;
  if (!blockInflight) {
    blockInflight = (async () => {
      try {
        const b = await rpc<{ number: Hex; hash: Hex; timestamp: Hex }>("eth_getBlockByNumber", ["latest", false], true);
        const n = BigInt(b.number);
        // Monotonic: a lagging load-balanced backend must never move the head backwards.
        if (!blockCache || n >= BigInt(blockCache.number)) {
          blockCache = { number: n.toString(), hash: b.hash, timestamp: Number(BigInt(b.timestamp)), fetchedAt: Date.now() };
        } else {
          blockCache = { ...blockCache, fetchedAt: Date.now() };
        }
        return blockCache;
      } finally {
        blockInflight = null;
      }
    })();
  }
  return blockInflight;
}

// ---------- relayer ----------
let _account: PrivateKeyAccount | null = null;
export function relayer(): PrivateKeyAccount {
  if (_account) return _account;
  const pk = process.env.PRIVATE_KEY || "";
  if (!/^0x[0-9a-fA-F]{64}$/.test(pk)) throw new Error("Server PRIVATE_KEY is not configured");
  _account = privateKeyToAccount(pk as Hex);
  return _account;
}

let fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; at: number } | null = null;
async function feeParams() {
  if (fees && Date.now() - fees.at < 15_000) return fees;
  const blk = await rpc<{ baseFeePerGas?: Hex }>("eth_getBlockByNumber", ["latest", false]);
  const base = BigInt(blk.baseFeePerGas ?? "0x174876e800");
  const prio = await rpc<Hex>("eth_maxPriorityFeePerGas").then(BigInt).catch(() => 2_000_000_000n);
  fees = { maxFeePerGas: base * 2n + prio, maxPriorityFeePerGas: prio, at: Date.now() };
  return fees;
}

let nextNonce: number | null = null;
async function allocNonce(): Promise<number> {
  if (nextNonce === null) {
    nextNonce = await primary.getTransactionCount({ address: relayer().address, blockTag: "pending" });
  }
  return nextNonce++;
}

export type RawReceipt = {
  status: Hex;
  blockNumber: Hex;
  transactionHash: Hex;
  gasUsed: Hex;
  logs: { data: Hex; topics: [Hex, ...Hex[]] }[];
};

async function sendRaw(raw: Hex): Promise<{ receipt: RawReceipt; ms: number; method: "sync" | "poll" }> {
  const t = performance.now();
  try {
    const receipt = await rpc<RawReceipt>("eth_sendRawTransactionSync", [raw]);
    return { receipt, ms: performance.now() - t, method: "sync" };
  } catch (e) {
    const msg = String((e as Error).message || "").toLowerCase();
    if (!/not (found|supported|available)|unknown method|does not exist/.test(msg)) throw e;
  }
  const hash = await rpc<Hex>("eth_sendRawTransaction", [raw]);
  for (;;) {
    const receipt = await rpc<RawReceipt | null>("eth_getTransactionReceipt", [hash]);
    if (receipt) return { receipt, ms: performance.now() - t, method: "poll" };
    if (performance.now() - t > 30_000) throw new Error("receipt timeout " + hash);
    await sleep(60);
  }
}

/** Sign + send a contract tx from the relayer with an explicit gas limit (Monad charges the full limit). */
export async function sendContractTx(data: Hex, gas: bigint, value = 0n) {
  const account = relayer();
  for (let attempt = 0; ; attempt++) {
    const f = await feeParams();
    const nonce = await allocNonce();
    const raw = await account.signTransaction({
      type: "eip1559", chainId: CHAIN_ID, nonce, to: CONTRACT, data, gas, value,
      maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas,
    });
    try {
      return await sendRaw(raw);
    } catch (e) {
      nextNonce = null; // resync from chain (another instance may share the key)
      const msg = String((e as Error).message || "").toLowerCase();
      if (attempt < 2 && /nonce|underpriced|replacement|already known/.test(msg)) continue;
      throw e;
    }
  }
}

export function decodeLogs(receipt: RawReceipt) {
  return receipt.logs
    .map((l) => {
      try { return decodeEventLog({ abi: ABI, data: l.data, topics: l.topics }); } catch { return null; }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

/** Replays a reverted tx at its execution block to recover the custom error (same block.number as the tx). */
export async function revertReason(data: Hex, blockNumberHex: Hex): Promise<{ name: string; args: string[] } | null> {
  try {
    await rpc("eth_call", [{ from: relayer().address, to: CONTRACT, data }, blockNumberHex]);
    return null;
  } catch (e) {
    type E = { data?: unknown; cause?: E; details?: string; message?: string };
    let cur: E | undefined = e as E;
    let d: unknown;
    while (cur && d === undefined) { d = cur.data; cur = cur.cause; }
    if (typeof d === "object" && d && "data" in d) d = (d as { data: unknown }).data;
    if (typeof d !== "string") d = String((e as E).details || (e as E).message).match(/0x[0-9a-fA-F]{8,}/)?.[0];
    try {
      const err = decodeErrorResult({ abi: ABI, data: d as Hex });
      return { name: err.errorName, args: (err.args ?? []).map((a) => String(a)) };
    } catch {
      return { name: "Reverted", args: [] };
    }
  }
}

// ---------- tiny per-IP rate limiter (in-memory, per instance) ----------
const buckets = new Map<string, { count: number; resetAt: number }>();
export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now > b.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (b.count >= max) return false;
  b.count++;
  return true;
}
export function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}

// deliveries created by this instance (fast allow-list for /api/confirm)
export const ourDeliveries = new Set<string>();

// ---------- confirmation details (for the buyer's screen) ----------
export type Confirmation = {
  tx: Hex; amount: string; courier: string; signedBlock: string; confirmedBlock: string; blockDelta: number;
};
export const confirmations = new Map<string, Confirmation>();

const confirmedEvent = (ABI as readonly { type: string; name?: string }[]).find(
  (x) => x.type === "event" && x.name === "DeliveryConfirmed",
);

/** Finds the DeliveryConfirmed event: in-memory first (same instance relayed it), else recent logs, newest first. */
export async function findConfirmation(deliveryId: string, createdBlock: bigint): Promise<Confirmation | null> {
  const hit = confirmations.get(deliveryId);
  if (hit) return hit;
  if (!confirmedEvent) return null;
  const head = BigInt(await rpc<Hex>("eth_blockNumber"));
  const CHUNK = 100n;
  for (let i = 0n, to = head; i < 10n && to >= createdBlock; i++, to -= CHUNK) {
    const from = to - CHUNK + 1n > createdBlock ? to - CHUNK + 1n : createdBlock;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const logs = await primary.getLogs({ address: CONTRACT, event: confirmedEvent as any, args: { deliveryId: BigInt(deliveryId) }, fromBlock: from, toBlock: to });
    const log = logs[0] as unknown as { transactionHash: Hex; args: { amount: bigint; courier: string; signedBlock: bigint; confirmedBlock: bigint; blockDelta: bigint } } | undefined;
    if (log) {
      const conf: Confirmation = {
        tx: log.transactionHash, amount: formatEther(log.args.amount), courier: log.args.courier,
        signedBlock: log.args.signedBlock.toString(), confirmedBlock: log.args.confirmedBlock.toString(), blockDelta: Number(log.args.blockDelta),
      };
      confirmations.set(deliveryId, conf);
      return conf;
    }
  }
  return null;
}
