"use client";

import { useEffect, useRef, useState } from "react";
import type QrScannerType from "qr-scanner";
import { decodeProof, encodeProof, short } from "@/lib/proof";
import { DEFAULT_WINDOW, DEMO_AMOUNT_MON } from "@/lib/config";
import { submitProof, useBuyerSession, useLiveProof, type ConfirmResult, type useLiveBlock } from "./hooks";
import { LiveQR, ResultCard, Spinner, Stat, TxLink } from "./ui";

type Role = "buyer" | "courier";
type Live = ReturnType<typeof useLiveBlock>;
type Confirmation = { tx: string; amount: string; courier: string; signedBlock: string; confirmedBlock: string; blockDelta: number };

export default function CameraMode({ live }: { live: Live }) {
  const [role, setRole] = useState<Role>("buyer");
  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="grid grid-cols-2 rounded-xl bg-white/5 p-1">
        {(["buyer", "courier"] as const).map((r) => (
          <button key={r} onClick={() => setRole(r)}
            className={`rounded-lg py-2 text-sm font-medium transition ${role === r ? "bg-[#836EF9] text-white shadow" : "text-neutral-400"}`}>
            {r === "buyer" ? "Alıcı" : "Kurye"}
          </button>
        ))}
      </div>
      <div className="flex flex-1 flex-col justify-center">
        {role === "buyer" ? <BuyerScreen live={live} /> : <CourierScanner live={live} />}
      </div>
    </div>
  );
}

/** Silent emergency override: ?w=16 / ?w=20 (1..256). */
function useWindowOverride() {
  const [w, setW] = useState(DEFAULT_WINDOW);
  useEffect(() => {
    const q = Number(new URLSearchParams(window.location.search).get("w"));
    if (Number.isInteger(q) && q >= 1 && q <= 256) setW(q);
  }, []);
  return w;
}

function BuyerScreen({ live }: { live: Live }) {
  const { block, blockTimeMs } = live;
  const buyer = useBuyerSession("teslim:camera-buyer");
  const { proof } = useLiveProof(buyer.session, buyer.delivery?.deliveryId ?? null, block);
  const win = useWindowOverride();
  const [status, setStatus] = useState<string>("Open");
  const [conf, setConf] = useState<Confirmation | null>(null);

  // ~1.2 s on-chain status poll (server caches per delivery → 429-safe); stops once confirmed with details.
  useEffect(() => {
    if (!buyer.delivery) return;
    setStatus("Open");
    setConf(null);
    let stop = false;
    const id = buyer.delivery.deliveryId;
    (async () => {
      while (!stop) {
        if (!document.hidden) {
          try {
            const j = await (await fetch(`/api/delivery?id=${id}`, { cache: "no-store" })).json();
            if (!stop && j.status) setStatus(j.status);
            if (!stop && j.confirmation) setConf(j.confirmation);
            if (j.status === "Confirmed" && j.confirmation) break;
          } catch { /* keep polling */ }
        }
        await new Promise((r) => setTimeout(r, 1200));
      }
    })();
    return () => { stop = true; };
  }, [buyer.delivery]);

  if (!buyer.delivery) {
    return (
      <div className="card text-center">
        <p className="text-sm text-neutral-300">Her blokta yenilenen QR · ekran görüntüsü geçersiz.</p>
        <button className="btn-primary mt-5 w-full" disabled={!buyer.session || buyer.creating} onClick={() => buyer.create(win)}>
          {buyer.creating ? <span className="inline-flex justify-center"><Spinner label="Zincire yazılıyor…" /></span> : "Teslimatı Başlat"}
        </button>
        <p className="mt-3 font-mono text-[11px] text-neutral-500">
          {DEMO_AMOUNT_MON} MON · {win} blok ≈ {((win * (blockTimeMs ?? 305)) / 1000).toFixed(1)} sn
        </p>
        {buyer.createError && <p className="mt-2 text-sm text-rose-400">{buyer.createError}</p>}
      </div>
    );
  }

  if (status === "Confirmed") {
    const maxW = buyer.delivery.maxBlockWindow;
    return (
      <div className="space-y-3">
        <div className="rounded-3xl border border-emerald-500/40 bg-emerald-500/10 p-5 text-center">
          <div className="text-5xl">✅</div>
          <div className="mt-2 text-2xl font-semibold text-emerald-300">Teslimat Onaylandı</div>
          <div className="mt-1 text-sm text-neutral-300">{conf?.amount ?? DEMO_AMOUNT_MON} MON kuryeye ödendi</div>
          {conf && (
            <>
              <div className="mt-4 grid grid-cols-2 gap-2 text-left">
                <Stat k="Δ blok" v={`${conf.blockDelta} / ${maxW}`} />
                <Stat k="süre" v={`≈${((conf.blockDelta * (blockTimeMs ?? 305)) / 1000).toFixed(1)} sn`} />
              </div>
              <div className="mt-3"><TxLink hash={conf.tx} /></div>
            </>
          )}
        </div>
        <button className="btn-primary w-full" onClick={buyer.reset}>Yeni Teslimat</button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <LiveQR text={proof ? encodeProof(proof) : null} />
      <div className="flex w-full max-w-[270px] items-center justify-between gap-2">
        <span key={proof?.blockNum.toString()} className="tick truncate font-mono text-xs tabular-nums text-neutral-300">
          {proof ? `#${proof.blockNum} · ${short(proof.blockHash, 4)}` : "…"}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <span className="rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-neutral-300">#{buyer.delivery.deliveryId}</span>
          <button onClick={buyer.reset} className="rounded-md px-1.5 py-0.5 text-[11px] text-neutral-500 hover:text-white">İptal</button>
        </span>
      </div>
    </div>
  );
}

function CourierScanner({ live }: { live: Live }) {
  const { blockTimeMs } = live;
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerRef = useRef<QrScannerType | null>(null);
  const busyRef = useRef(false);
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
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
    setSubmitting(true);
    setResult(null);
    setErr(null);
    try {
      setResult(await submitProof(p));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function start() {
    setCamError(null);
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
      setCamError(`Kamera açılamadı: ${(e as Error)?.message ?? e}`);
    }
  }

  const done = !!result || !!err;

  return (
    <div className="flex flex-col gap-3">
      {/* video stays mounted (the scanner is bound to it); only hidden once a result is shown */}
      <div className={`relative mx-auto aspect-square w-full max-w-[320px] overflow-hidden rounded-2xl bg-black ${done ? "hidden" : ""}`}>
        <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
        {!running && (
          <div className="absolute inset-0 grid place-items-center">
            {submitting ? <Spinner label="Doğrulanıyor…" /> : <button className="btn-go" onClick={start}>📷 Kamerayı Aç</button>}
          </div>
        )}
      </div>
      {camError && <p className="text-center text-xs text-amber-400">{camError}</p>}

      {result && <ResultCard r={result} blockTimeMs={blockTimeMs} />}
      {err && <p className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-300">{err}</p>}
      {done && <button className="btn-primary w-full" onClick={start}>↻ Tekrar Okut</button>}
    </div>
  );
}
