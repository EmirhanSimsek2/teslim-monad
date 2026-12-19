import { encodeFunctionData, formatEther, type Address, type Hex } from "viem";
import { ABI, CONTRACT } from "@/lib/config";
import {
  clientIp, CONFIRM_GAS, confirmations, decodeLogs, ourDeliveries, publicClient, rateLimit, relayer, revertReason, sendContractTx,
} from "@/lib/server/chain";

/**
 * Relays the courier's scan as a REAL confirmDelivery tx. Nothing is pre-checked off-chain: an expired proof is
 * sent anyway (explicit gas limit) so the contract itself rejects it on-chain with ExpiredProof.
 */
export async function POST(req: Request) {
  const t0 = performance.now();
  if (!rateLimit(`confirm:${clientIp(req)}`, 30, 60_000)) {
    return Response.json({ error: "Çok fazla deneme, bir dakika bekleyin." }, { status: 429 });
  }
  let body: { deliveryId?: string; blockNum?: string; blockHash?: string; signature?: string };
  try { body = await req.json(); } catch { return Response.json({ error: "bad json" }, { status: 400 }); }
  const { deliveryId, blockNum, blockHash, signature } = body;
  if (!deliveryId || !/^\d+$/.test(deliveryId) || !blockNum || !/^\d+$/.test(blockNum)
    || !blockHash || !/^0x[0-9a-fA-F]{64}$/.test(blockHash) || !signature || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    return Response.json({ error: "invalid proof payload" }, { status: 400 });
  }

  // Only relay for deliveries this demo created (keeps the faucet-funded relayer from paying for strangers).
  if (!ourDeliveries.has(deliveryId)) {
    try {
      const d = (await publicClient.readContract({ address: CONTRACT, abi: ABI, functionName: "getDelivery", args: [BigInt(deliveryId)] })) as { buyer: Address };
      if (d.buyer.toLowerCase() !== relayer().address.toLowerCase()) return Response.json({ error: "unknown delivery" }, { status: 404 });
      ourDeliveries.add(deliveryId);
    } catch (e) {
      return Response.json({ error: (e as Error).message?.slice(0, 200) }, { status: 502 });
    }
  }

  try {
    const data = encodeFunctionData({
      abi: ABI, functionName: "confirmDelivery",
      args: [BigInt(deliveryId), BigInt(blockNum), blockHash as Hex, signature as Hex],
    });
    const { receipt, ms, method } = await sendContractTx(data, CONFIRM_GAS);
    const execBlock = BigInt(receipt.blockNumber);
    const base = {
      tx: receipt.transactionHash,
      signedBlock: blockNum,
      execBlock: execBlock.toString(),
      blockDelta: Number(execBlock - BigInt(blockNum)),
      sendToReceiptMs: Math.round(ms),
      method,
      gasLimit: Number(CONFIRM_GAS),
    };
    if (receipt.status === "0x1") {
      const ev = decodeLogs(receipt).find((e) => e.eventName === "DeliveryConfirmed");
      const a = ev?.args as { amount: bigint; blockDelta: bigint; courier: Address } | undefined;
      if (a) confirmations.set(deliveryId, { tx: receipt.transactionHash, amount: formatEther(a.amount), courier: a.courier, signedBlock: blockNum, confirmedBlock: execBlock.toString(), blockDelta: Number(a.blockDelta) });
      return Response.json({
        ...base, status: "confirmed",
        blockDelta: a ? Number(a.blockDelta) : base.blockDelta,
        amount: a ? formatEther(a.amount) : null, courier: a?.courier ?? null,
        serverTotalMs: Math.round(performance.now() - t0),
      });
    }
    const reason = await revertReason(data, receipt.blockNumber);
    return Response.json({
      ...base, status: "rejected", error: reason,
      ...(reason?.name === "ExpiredProof" ? { blockDelta: Number(reason.args[0]), maxWindow: Number(reason.args[1]) } : {}),
      serverTotalMs: Math.round(performance.now() - t0),
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message?.slice(0, 240) }, { status: 502 });
  }
}
