"use client";

import { useEffect, useRef, useState } from "react";
import type QrScannerType from "qr-scanner";
import { decodeProof, encodeProof, short, type Proof } from "@/lib/proof";
import { DEMO_AMOUNT_MON } from "@/lib/config";
import { submitProof, useBuyerSession, useLiveProof, type ConfirmResult, type useLiveBlock } from "./hooks";
import { BlockTicker, LiveQR, ResultCard, TxLink, WindowPicker } from "./ui";
import { DEFAULT_WINDOW } from "@/lib/config";

type Role = "buyer" | "courier";

export default function CameraMode({ live }: { live: ReturnType<typeof useLiveBlock> }) {
  const [role, setRole] = useState<Role>("buyer");
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <button className={role === "buyer" ? "seg seg-on" : "seg"} onClick={() => setRole("buyer")}>Alıcı · Canlı QR Ekranı</button>
        <button className={role === "courier" ? "seg seg-on" : "seg"} onClick={() => setRole("courier")}>Kurye · Kamera QR Okuyucu</button>
      </div>
      {role === "buyer" ? <BuyerScreen live={live} /> : <CourierScanner live={live} />}
    </div>
  );
}

function BuyerScreen({ live }: { live: ReturnType<typeof useLiveBlock> }) {
  const { block, blockTimeMs, error } = live;
  const buyer = useBuyerSession("teslim:camera-buyer");
  const { proof } = useLiveProof(buyer.session, buyer.delivery?.deliveryId ?? null, block);
  const [status, setStatus] = useState<string>("Open");
  const [win, setWin] = useState(DEFAULT_WINDOW);

  // Watch the delivery until the courier's scan confirms it on-chain.
  useEffect(() => {
    if (!buyer.delivery) return;
    setStatus("Open");
    let stop = false;
    const id = buyer.delivery.deliveryId;
    (async () => {
      while (!stop) {
        try {
          const j = await (await fetch(`/api/delivery?id=${id}`, { cache: "no-store" })).json();
          if (j.status) setStatus(j.status);
          if (j.status === "Confirmed") break;
        } catch { /* keep polling */ }
        await new Promise((r) => setTimeout(r, 1000));
      }
    })();
    return () => { stop = true; };
  }, [buyer.delivery]);

  return (
    <section className="card mx-auto max-w-md">
      <BlockTicker block={block} blockTimeMs={blockTimeMs} error={error} />
      {!buyer.delivery ? (
        <div className="mt-6 space-y-3">
          <button className="btn-primary w-full" disabled={!buyer.session || buyer.creating} onClick={() => buyer.create(win)}>
            {buyer.creating ? "Zincire yazılıyor…" : `Teslimatı Başlat (${DEMO_AMOUNT_MON} MON kilitle)`}
          </button>
          <WindowPicker value={win} onChange={setWin} />
          {buyer.createError && <p className="text-sm text-rose-400">{buyer.createError}</p>}
        </div>
      ) : status === "Confirmed" ? (
        <div className="mt-6 space-y-3 text-center">
          <div className="text-6xl">✅</div>
          <div className="text-xl font-semibold text-emerald-300">Teslim edildi · ödeme kuryede</div>
          <button className="btn-ghost w-full" onClick={buyer.reset}>↻ Yeni teslimat</button>
        </div>
      ) : (
        <div className="mt-4 flex flex-col items-center gap-3">
          <LiveQR text={proof ? encodeProof(proof) : null} size={300} />
          <div className="font-mono text-[11px] text-neutral-500">
            teslimat #{buyer.delivery.deliveryId} · pencere {buyer.delivery.maxBlockWindow} blok · signer {buyer.session ? short(buyer.session.address, 4) : ""}
          </div>
          <div className="text-xs text-neutral-400">Kurye bu kodu kendi telefonunun kamerasıyla okutmalı. Her blokta (~0.3 sn) yenilenir.</div>
          <TxLink hash={buyer.delivery.tx} label="createDelivery tx" />
        </div>
      )}
    </section>
  );
}

function CourierScanner({ live }: { live: ReturnType<typeof useLiveBlock> }) {
  const { block, blockTimeMs, error, latest } = live;
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerRef = useRef<QrScannerType | null>(null);
  const busyRef = useRef(false);
  const [running, setRunning] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [scanned, setScanned] = useState<{ p: Proof; ageBlocks: number | null } | null>(null);
  const [result, setResult] = useState<ConfirmResult | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => () => { scannerRef.current?.destroy(); scannerRef.current = null; }, []);

  async function onDecode(text: string) {
    if (busyRef.current) return;
    const p = decodeProof(text);
    if (!p) return;
    busyRef.current = true;
    scannerRef.current?.stop();
    setRunning(false);
    const head = latest.current?.number;
    setScanned({ p, ageBlocks: head ? Number(head - p.blockNum) : null });
    setResult(null);
    setErr(null);
    try {
      setResult(await submitProof(p));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function start() {
    setCamError(null);
    setScanned(null);
    setResult(null);
    setErr(null);
    busyRef.current = false;
    try {
      if (!scannerRef.current && videoRef.current) {
        const QrScanner = (await import("qr-scanner")).default;
        scannerRef.current = new QrScanner(videoRef.current, (r) => onDecode(r.data), {
          preferredCamera: "environment", maxScansPerSecond: 20, highlightScanRegion: true, highlightCodeOutline: true,
          returnDetailedScanResult: true,
        });
      }
      await scannerRef.current?.start();
      setRunning(true);
    } catch (e) {
      setCamError(`Kamera açılamadı: ${(e as Error)?.message ?? e}. HTTPS ve kamera izni gerekli.`);
    }
  }

  return (
    <section className="card mx-auto max-w-md space-y-3">
      <BlockTicker block={block} blockTimeMs={blockTimeMs} error={error} />
      <div className="relative overflow-hidden rounded-2xl bg-black">
        <video ref={videoRef} className="aspect-square w-full object-cover" muted playsInline />
        {!running && (
          <div className="absolute inset-0 grid place-items-center">
            <button className="btn-go" onClick={start}>{scanned ? "↻ Tekrar tara" : "📷 Kamerayı aç & QR okut"}</button>
          </div>
        )}
      </div>
      {camError && <p className="text-sm text-amber-400">{camError}</p>}
      {scanned && (
        <div className="font-mono text-[11px] text-neutral-400">
          okundu: teslimat #{scanned.p.deliveryId.toString()} · B={scanned.p.blockNum.toString()}
          {scanned.ageBlocks !== null && <> · okuma anında {scanned.ageBlocks} blok eski</>}
          {!result && !err && <span className="text-[#a594ff]"> · zincire gönderiliyor…</span>}
        </div>
      )}
      {result && <ResultCard r={result} blockTimeMs={blockTimeMs} />}
      {err && <p className="text-sm text-rose-400">{err}</p>}
    </section>
  );
}
