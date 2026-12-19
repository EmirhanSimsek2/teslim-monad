import { encodePacked, keccak256, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { CHAIN_ID, CONTRACT } from "./config";

export type Proof = {
  deliveryId: bigint;
  blockNum: bigint;
  blockHash: Hex;
  signature: Hex;
};

/** Inner hash; the contract wraps it in the EIP-191 prefix (signMessage raw does the same). */
export function proofInner(deliveryId: bigint, blockNum: bigint, blockHash: Hex): Hex {
  return keccak256(
    encodePacked(
      ["uint256", "address", "uint256", "uint256", "bytes32"],
      [BigInt(CHAIN_ID), CONTRACT, deliveryId, blockNum, blockHash],
    ),
  );
}

export async function signProof(
  session: PrivateKeyAccount,
  deliveryId: bigint,
  blockNum: bigint,
  blockHash: Hex,
): Promise<Proof> {
  const signature = await session.signMessage({ message: { raw: proofInner(deliveryId, blockNum, blockHash) } });
  return { deliveryId, blockNum, blockHash, signature };
}

// QR payload in the QR "alphanumeric" charset (0-9 A-Z and ':') so the code stays small and scans fast.
// TSL1:<deliveryId>:<blockNum>:<BLOCKHASH hex>:<SIGNATURE hex>
export function encodeProof(p: Proof): string {
  return [
    "TSL1",
    p.deliveryId.toString(),
    p.blockNum.toString(),
    p.blockHash.slice(2).toUpperCase(),
    p.signature.slice(2).toUpperCase(),
  ].join(":");
}

export function decodeProof(text: string): Proof | null {
  const parts = text.trim().split(":");
  if (parts.length !== 5 || parts[0].toUpperCase() !== "TSL1") return null;
  const [, id, b, h, s] = parts;
  if (!/^\d+$/.test(id) || !/^\d+$/.test(b) || !/^[0-9a-fA-F]{64}$/.test(h) || !/^[0-9a-fA-F]{130}$/.test(s)) return null;
  return {
    deliveryId: BigInt(id),
    blockNum: BigInt(b),
    blockHash: ("0x" + h.toLowerCase()) as Hex,
    signature: ("0x" + s.toLowerCase()) as Hex,
  };
}

export const short = (h: string, n = 6) => (h.length > 2 * n + 2 ? `${h.slice(0, n + 2)}…${h.slice(-n)}` : h);
