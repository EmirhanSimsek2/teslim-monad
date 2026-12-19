"use client";

import { useEffect, useRef } from "react";
import QRCode from "qrcode";
import { txUrl } from "@/lib/config";
import type { ConfirmResult } from "./hooks";

const QR_PX = 540; // internal canvas resolution; scaled down by CSS for crisp edges

export function LiveQR({ text }: { text: string | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current || !text) return;
    const canvas = ref.current;
    QRCode.toCanvas(canvas, text, {
      errorCorrectionLevel: "L", margin: 1, width: QR_PX, color: { dark: "#000000", light: "#ffffff" },
    }, () => {
      // qrcode writes an inline pixel size; let CSS scale the canvas to its frame instead
      canvas.style.width = "100%";
      canvas.style.height = "100%";
    });
  }, [text]);
  return (
    <div className="mx-auto grid aspect-square w-full max-w-[270px] place-items-center rounded-2xl bg-white p-2.5 shadow-[0_0_60px_-12px_rgba(131,110,249,0.55)]">
      {text ? (
        <canvas ref={ref} width={QR_PX} height={QR_PX} className="block h-full w-full [image-rendering:pixelated]" />
      ) : (
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-neutral-300 border-t-neutral-700" />
      )}
    </div>
  );
}

export function TxLink({ hash }: { hash: string }) {
  return (
    <a href={txUrl(hash)} target="_blank" rel="noreferrer" className="font-mono text-xs text-[#b3a6ff] hover:text-white">
      Tx ↗
    </a>
  );
}

export function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-xl bg-black/30 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wider text-neutral-500">{k}</div>
      <div className="font-mono text-base tabular-nums text-white">{v}</div>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-neutral-200">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
      {label}
    </div>
  );
}

export function ResultCard({ r, blockTimeMs }: { r: ConfirmResult; blockTimeMs: number | null }) {
  const bt = blockTimeMs ?? 305;
  if (r.status === "confirmed") {
    return (
      <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4">
        <div className="flex items-baseline justify-between">
          <div className="text-xl font-semibold text-emerald-300">✅ Onaylandı</div>
          <TxLink hash={r.tx} />
        </div>
        <div className="mt-0.5 text-sm text-neutral-300">{r.amount ?? "0.01"} MON ödendi</div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Stat k="süre" v={`${r.sendToReceiptMs} ms`} />
          <Stat k="Δ blok" v={`Δ${r.blockDelta} blok`} />
        </div>
      </div>
    );
  }
  const expired = r.error?.name === "ExpiredProof";
  const over = expired && r.maxWindow ? Math.max(0, r.blockDelta - r.maxWindow) : null;
  return (
    <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4">
      <div className="flex items-baseline justify-between">
        <div className="text-xl font-semibold text-rose-300">❌ {expired ? "Süresi Doldu" : "Reddedildi"}</div>
        <TxLink hash={r.tx} />
      </div>
      <div className="mt-1 flex items-center gap-2 text-sm text-neutral-300">
        <span className="rounded-md bg-rose-500/20 px-1.5 py-0.5 font-mono text-[11px] text-rose-200">{r.error?.name ?? "revert"}</span>
        Depozito kilitli kaldı
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Stat k="Δ blok" v={`Δ${r.blockDelta}${r.maxWindow ? ` / ${r.maxWindow}` : ""}`} />
        <Stat k="gecikme" v={over !== null ? `+${((over * bt) / 1000).toFixed(1)} sn geç` : "—"} />
      </div>
    </div>
  );
}
