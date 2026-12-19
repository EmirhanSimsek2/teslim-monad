import { connection } from "next/server";
import { encodeFunctionData, isAddress, parseEther, type Address } from "viem";
import { ABI, CONTRACT, DEFAULT_WINDOW, DEMO_AMOUNT_MON } from "@/lib/config";
import {
  clientIp, CREATE_GAS, decodeLogs, findConfirmation, ourDeliveries, publicClient, rateLimit, relayer, sendContractTx,
} from "@/lib/server/chain";

const STATUS = ["None", "Open", "Confirmed", "Cancelled"] as const;
// Per-delivery status cache: many polls from buyer phones share one RPC read per ~700 ms.
const statusCache = new Map<string, { at: number; body: Record<string, unknown> }>();

/**
 * Creates a REAL on-chain delivery for the demo. The server relayer deposits 0.01 MON as the buyer and is also
 * registered as the courier (so the payout returns to it); the browser-generated sessionSigner is the only key
 * that can produce a valid proof.
 */
export async function POST(req: Request) {
  const ip = clientIp(req);
  if (!rateLimit(`create:${ip}`, 8, 10 * 60_000)) {
    return Response.json({ error: "Çok fazla teslimat oluşturuldu, birkaç dakika sonra tekrar deneyin." }, { status: 429 });
  }
  let body: { sessionSigner?: string; maxBlockWindow?: number };
  try { body = await req.json(); } catch { return Response.json({ error: "bad json" }, { status: 400 }); }
  const signer = body.sessionSigner;
  if (!signer || !isAddress(signer)) return Response.json({ error: "invalid sessionSigner" }, { status: 400 });
  const win = Number(body.maxBlockWindow ?? DEFAULT_WINDOW);
  if (!Number.isInteger(win) || win < 1 || win > 256) return Response.json({ error: "maxBlockWindow must be 1..256" }, { status: 400 });

  try {
    const courier = relayer().address;
    const data = encodeFunctionData({ abi: ABI, functionName: "createDelivery", args: [courier, signer as Address, BigInt(win)] });
    const { receipt, ms, method } = await sendContractTx(data, CREATE_GAS, parseEther(DEMO_AMOUNT_MON));
    if (receipt.status !== "0x1") return Response.json({ error: "createDelivery reverted", tx: receipt.transactionHash }, { status: 502 });
    const ev = decodeLogs(receipt).find((e) => e.eventName === "DeliveryCreated");
    const args = ev?.args as { deliveryId: bigint; maxBlockWindow: bigint } | undefined;
    if (!args) return Response.json({ error: "no DeliveryCreated event", tx: receipt.transactionHash }, { status: 502 });
    ourDeliveries.add(args.deliveryId.toString());
    return Response.json({
      deliveryId: args.deliveryId.toString(),
      maxBlockWindow: Number(args.maxBlockWindow),
      amount: DEMO_AMOUNT_MON,
      courier,
      tx: receipt.transactionHash,
      block: Number(BigInt(receipt.blockNumber)),
      ms: Math.round(ms),
      method,
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message?.slice(0, 240) }, { status: 502 });
  }
}

/** Delivery status (used by the buyer screen in camera mode to detect the courier's confirmation). */
export async function GET(req: Request) {
  await connection();
  const id = new URL(req.url).searchParams.get("id");
  if (!id || !/^\d+$/.test(id)) return Response.json({ error: "id required" }, { status: 400 });
  if (!rateLimit(`status:${clientIp(req)}`, 120, 60_000)) return Response.json({ error: "rate limited" }, { status: 429 });
  const cached = statusCache.get(id);
  if (cached && (cached.body.status === "Confirmed" || Date.now() - cached.at < 700)) {
    return Response.json(cached.body, { headers: { "cache-control": "no-store" } });
  }
  try {
    const d = (await publicClient.readContract({ address: CONTRACT, abi: ABI, functionName: "getDelivery", args: [BigInt(id)] })) as {
      buyer: Address; courier: Address; sessionSigner: Address; amount: bigint; createdBlock: bigint; maxBlockWindow: number; status: number;
    };
    const status = STATUS[d.status] ?? "None";
    const confirmation = status === "Confirmed" ? await findConfirmation(id, d.createdBlock).catch(() => null) : null;
    const body = {
      deliveryId: id, status, courier: d.courier, sessionSigner: d.sessionSigner,
      amount: d.amount.toString(), maxBlockWindow: Number(d.maxBlockWindow), createdBlock: Number(d.createdBlock),
      confirmation,
    };
    if (status !== "Confirmed" || confirmation) statusCache.set(id, { at: Date.now(), body });
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return Response.json({ error: (e as Error).message?.slice(0, 200) }, { status: 502 });
  }
}
