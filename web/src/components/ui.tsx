"use client";

import { useEffect, useRef } from "react";
import QRCode from "qrcode";
import { txUrl, EXPLORER } from "@/lib/config";
import { short } from "@/lib/proof";
import type { ConfirmResult, LiveBlock } from "./hooks";

export function LiveQR({ text, size = 260, dim = false }: { text: string | null; size?: number; dim?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current || !text) return;
    QRCode.toCanvas(ref.current, text, { errorCorrectionLevel: "L", margin: 2, width: size, color: { dark: "#000000", light: "#ffffff" } });
  }, [text, size]);
  return (
    <div className="relative grid place-items-center rounded-2xl bg-white p-1" style={{ width: size + 8, height: size + 8 }}>
      {text ? (
        <canvas ref={ref} width={size} height={size} className={dim ? "opacity-40 grayscale" : ""} />
      ) : (
        <div className="text-sm text-neutral-500">QR bekleniyor…</div>
      )}
    </div>
  );
}

export function BlockTicker({ block, blockTimeMs, error }: { block: LiveBlock | null; blockTimeMs: number | null; error: string | null }) {
  return (
    <div className="flex items-end justify-between gap-4">
      <div>
        <div className="text-[11px] uppercase tracking-[0.2em] text-neutral-500">Monad Testnet · canlı blok</div>
        <div key={block?.number.toString()} className="tick font-mono text-4xl font-semibold tabular-nums text-white sm:text-5xl">
          #{block ? block.number.toString() : "…"}
        </div>
        <div className="font-mono text-xs text-neutral-400">blockhash {block ? short(block.hash, 8) : "…"}</div>
      </div>
      <div className="text-right font-mono text-xs text-neutral-500">
        {error ? <span className="text-amber-400">{error}</span> : <>~{blockTimeMs ? Math.round(blockTimeMs) : 305} ms/blok</>}
      </div>
    </div>
  );
}

export function TxLink({ hash, label }: { hash: string; label?: string }) {
  return (
    <a href={txUrl(hash)} target="_blank" rel="noreferrer" className="font-mono text-xs text-[#a594ff] underline decoration-dotted underline-offset-4 hover:text-white">
      {label ?? `Monadscan tx ${short(hash, 5)}`} ↗
    </a>
  );
}

export function ResultCard({ r, blockTimeMs }: { r: ConfirmResult; blockTimeMs: number | null }) {
  const bt = blockTimeMs ?? 305;
  if (r.status === "confirmed") {
    return (
      <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4">
        <div className="text-lg font-semibold text-emerald-300">✅ Onaylandı & Ödeme Serbest</div>
        <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-sm">
          <Stat k="gönder→makbuz" v={`${r.sendToReceiptMs} ms`} hi />
          <Stat k="Δ blok" v={`${r.blockDelta}`} />
          <Stat k="kanıt yaşı" v={`≈${((r.blockDelta * bt) / 1000).toFixed(1)} sn`} />
        </div>
        <div className="mt-2 text-xs text-neutral-400">
          {r.amount ? `${r.amount} MON kuryeye ödendi · ` : ""}tarayıcıdan toplam {r.clientMs} ms · {r.method === "sync" ? "eth_sendRawTransactionSync" : "receipt polling"}
        </div>
        <div className="mt-2"><TxLink hash={r.tx} /></div>
      </div>
    );
  }
  const expired = r.error?.name === "ExpiredProof";
  const over = expired && r.maxWindow ? r.blockDelta - r.maxWindow : null;
  return (
    <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4">
      <div className="text-lg font-semibold text-rose-300">❌ Reddedildi · zincir üstünde <span className="font-mono">{r.error?.name ?? "revert"}</span></div>
      <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-sm">
        <Stat k="Δ blok" v={`${r.blockDelta}${r.maxWindow ? ` > ${r.maxWindow}` : ""}`} hi />
        <Stat k="kanıt yaşı" v={`≈${((r.blockDelta * bt) / 1000).toFixed(1)} sn`} />
        <Stat k="pencere dışı" v={over !== null ? `+${over} blok ≈ ${((over * bt) / 1000).toFixed(1)} sn` : "—"} />
      </div>
      <div className="mt-2 text-xs text-neutral-400">
        Gerçek tx gönderildi ve kontrat tarafından revert edildi ({r.sendToReceiptMs} ms). Depozito kilitli kalır.
      </div>
      <div className="mt-2"><TxLink hash={r.tx} /></div>
    </div>
  );
}

function Stat({ k, v, hi }: { k: string; v: string; hi?: boolean }) {
  return (
    <div className="rounded-lg bg-black/30 px-2 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-neutral-500">{k}</div>
      <div className={hi ? "text-white" : "text-neutral-300"}>{v}</div>
    </div>
  );
}

export function AddressLink({ address, label }: { address: string; label?: string }) {
  return (
    <a href={`${EXPLORER}/address/${address}`} target="_blank" rel="noreferrer" className="font-mono text-xs text-neutral-400 underline decoration-dotted underline-offset-4 hover:text-white">
      {label ?? short(address, 5)} ↗
    </a>
  );
}

export function WindowPicker({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="flex items-center gap-2 text-xs text-neutral-400">
      <span>maxBlockWindow</span>
      {[12, 16, 20].map((w) => (
        <button key={w} type="button" onClick={() => onChange(w)}
          className={`rounded-full border px-2.5 py-1 font-mono ${value === w ? "border-[#836EF9]/70 bg-[#836EF9]/20 text-white" : "border-white/10 text-neutral-400"}`}>
          {w}
        </button>
      ))}
      <span className="font-mono text-neutral-500">≈{((value * 305) / 1000).toFixed(1)} sn</span>
    </div>
  );
}
