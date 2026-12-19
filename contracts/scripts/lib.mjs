// Shared helpers for TeslimProof scripts (Monad Testnet 10143).
import fs from 'node:fs';
import solc from 'solc';
import { createPublicClient, http, defineChain, fallback } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export const CHAIN_ID = 10143;
export const RPCS = [
  process.env.MONAD_RPC_URL || 'https://testnet-rpc.monad.xyz',
  // rpc.testnet.monad.xyz timed out from here (connect timeout) — add it back via MONAD_RPC_URL_FALLBACK if it recovers
  ...(process.env.MONAD_RPC_URL_FALLBACK_ENABLED ? [process.env.MONAD_RPC_URL_FALLBACK] : []),
];
export const EXPLORER = 'https://testnet.monadscan.com';
export const ROOT = new URL('../', import.meta.url);

export const chain = defineChain({
  id: CHAIN_ID, name: 'Monad Testnet',
  nativeCurrency: { name: 'MON', symbol: 'MON', decimals: 18 },
  rpcUrls: { default: { http: RPCS } },
  blockExplorers: { default: { name: 'Monadscan', url: EXPLORER } },
});

export const client = createPublicClient({
  chain,
  transport: fallback(RPCS.map((u) => http(u, { timeout: 20_000, retryCount: 0 }))),
});

export function getAccount() {
  const pk = process.env.PRIVATE_KEY || '';
  if (!/^0x[0-9a-fA-F]{64}$/.test(pk)) throw new Error('PRIVATE_KEY missing/invalid in .env');
  return privateKeyToAccount(pk);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const now = () => performance.now();

/** JSON-RPC with 429 backoff. */
export async function rpc(method, params = []) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await client.request({ method, params });
    } catch (e) {
      const status = e.status ?? e.cause?.status;
      if (status === 429 && attempt < 10) { await sleep(150 * (attempt + 1)); continue; }
      throw e;
    }
  }
}

/** Send a signed tx; prefer eth_sendRawTransactionSync, fall back to 60 ms receipt polling. */
export async function sendRaw(raw) {
  const t = now();
  try {
    const receipt = await rpc('eth_sendRawTransactionSync', [raw]);
    return { receipt, ms: now() - t, method: 'sync' };
  } catch (e) {
    const msg = (e.shortMessage || e.message || '').toLowerCase();
    // A revert inside sync can surface as an error on some nodes; only fall back for "unsupported"-type errors.
    if (!/not (found|supported|available)|unknown method|does not exist/.test(msg)) throw e;
  }
  const hash = await rpc('eth_sendRawTransaction', [raw]);
  for (;;) {
    const receipt = await rpc('eth_getTransactionReceipt', [hash]);
    if (receipt) return { receipt, ms: now() - t, method: 'poll' };
    if (now() - t > 30_000) throw new Error('receipt timeout ' + hash);
    await sleep(60);
  }
}

export const COMPILER_VERSION = '0.8.39+commit.ce47f2c8';
export const SOURCE_PATH = 'src/TeslimProof.sol';

export function stdJsonInput() {
  const content = fs.readFileSync(new URL(SOURCE_PATH, ROOT), 'utf8');
  return {
    language: 'Solidity',
    sources: { [SOURCE_PATH]: { content } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: 'cancun',
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'metadata'] } },
    },
  };
}

export function compile() {
  const input = stdJsonInput();
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errs = (out.errors || []).filter((e) => e.severity === 'error');
  if (errs.length) throw new Error(errs.map((e) => e.formattedMessage).join('\n'));
  for (const w of (out.errors || []).filter((e) => e.severity !== 'error')) console.warn(w.formattedMessage);
  const c = out.contracts[SOURCE_PATH].TeslimProof;
  return { input, abi: c.abi, bytecode: '0x' + c.evm.bytecode.object, metadata: c.metadata };
}

export async function feeParams() {
  const blk = await rpc('eth_getBlockByNumber', ['latest', false]);
  const base = BigInt(blk.baseFeePerGas ?? '0x174876e800');
  const prio = await rpc('eth_maxPriorityFeePerGas').then(BigInt).catch(() => 2_000_000_000n);
  return { maxFeePerGas: base * 2n + prio, maxPriorityFeePerGas: prio };
}

export function readDeployment() {
  return JSON.parse(fs.readFileSync(new URL('deployments/monad-testnet.json', ROOT), 'utf8'));
}
