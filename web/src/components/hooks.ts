"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { BLOCK_POLL_MS, DEFAULT_WINDOW } from "@/lib/config";
import { signProof, type Proof } from "@/lib/proof";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type LiveBlock = { number: bigint; hash: Hex; seenAt: number };

/** Live Monad head via our cached /api/block (one shared RPC call for every visitor). */
export function useLiveBlock() {
  const [block, setBlock] = useState<LiveBlock | null>(null);
  const [blockTimeMs, setBlockTimeMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef<LiveBlock | null>(null);

  useEffect(() => {
    let stop = false;
    let last = 0n;
    const hist: { n: bigint; t: number }[] = [];
    (async () => {
      while (!stop) {
        if (document.hidden) { await sleep(1000); continue; }
        const t = performance.now();
        try {
          const r = await fetch("/api/block", { cache: "no-store" });
          const j = await r.json();
          if (j.number) {
            const n = BigInt(j.number);
            if (n > last) {
              last = n;
              const b = { number: n, hash: j.hash as Hex, seenAt: Date.now() };
              latest.current = b;
              setBlock(b);
              hist.push({ n, t: b.seenAt });
              if (hist.length > 30) hist.shift();
              if (hist.length > 5) {
                const a = hist[0], z = hist[hist.length - 1];
                setBlockTimeMs((z.t - a.t) / Number(z.n - a.n));
              }
            }
            setError(null);
          } else setError(j.error || "blok alınamadı");
        } catch {
          setError("ağ hatası");
        }
        await sleep(Math.max(0, BLOCK_POLL_MS - (performance.now() - t)));
      }
    })();
    return () => { stop = true; };
  }, []);

  return { block, blockTimeMs, error, latest };
}

type Stored = { pk: Hex; delivery: Delivery | null };
export type Delivery = { deliveryId: string; maxBlockWindow: number; tx: string; ms: number; amount: string };

/** Ephemeral buyer session key — generated and kept ONLY in this browser tab (sessionStorage). */
export function useBuyerSession(storageKey: string) {
  const [session, setSession] = useState<PrivateKeyAccount | null>(null);
  const [delivery, setDeliveryState] = useState<Delivery | null>(null);
  const pkRef = useRef<Hex | null>(null);

  useEffect(() => {
    let stored: Stored | null = null;
    try { stored = JSON.parse(sessionStorage.getItem(storageKey) || "null"); } catch { /* ignore */ }
    const pk = stored?.pk ?? generatePrivateKey();
    pkRef.current = pk;
    setSession(privateKeyToAccount(pk));
    setDeliveryState(stored?.delivery ?? null);
    sessionStorage.setItem(storageKey, JSON.stringify({ pk, delivery: stored?.delivery ?? null }));
    // A restored delivery that is no longer Open (confirmed/cancelled) is dropped together with its session key.
    const restored = stored?.delivery;
    if (restored) {
      fetch(`/api/delivery?id=${restored.deliveryId}`, { cache: "no-store" })
        .then((r) => r.json())
        .then((j) => {
          if (j.status && j.status !== "Open") {
            const fresh = generatePrivateKey();
            pkRef.current = fresh;
            setSession(privateKeyToAccount(fresh));
            setDeliveryState(null);
            sessionStorage.setItem(storageKey, JSON.stringify({ pk: fresh, delivery: null }));
          }
        })
        .catch(() => {});
    }
  }, [storageKey]);

  const setDelivery = useCallback((d: Delivery | null) => {
    setDeliveryState(d);
    if (pkRef.current) sessionStorage.setItem(storageKey, JSON.stringify({ pk: pkRef.current, delivery: d }));
  }, [storageKey]);

  /** New delivery → fresh session key, so an old screenshot can never match a new delivery. */
  const reset = useCallback(() => {
    const pk = generatePrivateKey();
    pkRef.current = pk;
    setSession(privateKeyToAccount(pk));
    setDeliveryState(null);
    sessionStorage.setItem(storageKey, JSON.stringify({ pk, delivery: null }));
  }, [storageKey]);

  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const create = useCallback(async (maxBlockWindow = DEFAULT_WINDOW) => {
    if (!session) return;
    setCreating(true);
    setCreateError(null);
    try {
      const r = await fetch("/api/delivery", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionSigner: session.address, maxBlockWindow }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "oluşturulamadı");
      setDelivery({ deliveryId: j.deliveryId, maxBlockWindow: j.maxBlockWindow, tx: j.tx, ms: j.ms, amount: j.amount });
    } catch (e) {
      setCreateError((e as Error).message);
    } finally {
      setCreating(false);
    }
  }, [session, setDelivery]);

  return { session, delivery, setDelivery, reset, create, creating, createError };
}

/** Re-signs keccak256(chainid, contract, deliveryId, B, blockhash(B)) for every new block (<2 ms, zero gas). */
export function useLiveProof(session: PrivateKeyAccount | null, deliveryId: string | null, block: LiveBlock | null) {
  const [proof, setProof] = useState<Proof | null>(null);
  const [signMs, setSignMs] = useState<number | null>(null);
  useEffect(() => {
    if (!session || !deliveryId || !block) { setProof(null); return; }
    let cancelled = false;
    const t = performance.now();
    signProof(session, BigInt(deliveryId), block.number, block.hash).then((p) => {
      if (cancelled) return;
      setSignMs(performance.now() - t);
      setProof(p);
    });
    return () => { cancelled = true; };
  }, [session, deliveryId, block]);
  return { proof, signMs };
}

export type ConfirmResult = {
  status: "confirmed" | "rejected";
  tx: string;
  signedBlock: string;
  execBlock: string;
  blockDelta: number;
  maxWindow?: number;
  sendToReceiptMs: number;
  serverTotalMs: number;
  clientMs: number;
  method: string;
  amount?: string | null;
  error?: { name: string; args: string[] } | null;
};

export async function submitProof(p: Proof): Promise<ConfirmResult> {
  const t = performance.now();
  const r = await fetch("/api/confirm", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      deliveryId: p.deliveryId.toString(), blockNum: p.blockNum.toString(), blockHash: p.blockHash, signature: p.signature,
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || "gönderilemedi");
  return { ...j, clientMs: Math.round(performance.now() - t) };
}
