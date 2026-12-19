"use client";

import { useEffect, useRef, useState } from "react";
import { encodeProof, short, type Proof } from "@/lib/proof";
import { DEMO_AMOUNT_MON } from "@/lib/config";
import { submitProof, useBuyerSession, useLiveProof, type ConfirmResult, type useLiveBlock } from "./hooks";
import { BlockTicker, LiveQR, ResultCard, TxLink, WindowPicker } from "./ui";
import { DEFAULT_WINDOW } from "@/lib/config";

const SCREENSHOT_DELAY_MS = 5000;

export default function TryNow({ live }: { live: ReturnType<typeof useLiveBlock> }) {
  const { block, blockTimeMs, error } = live;
  const buyer = useBuyerSession("teslim:trynow");
  const { proof, signMs } = useLiveProof(buyer.session, buyer.delivery?.deliveryId ?? null, block);

  const [frozen, setFrozen] = useState<Proof | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [busy, setBusy] = useState<"screenshot" | "live" | null>(null);
  const [shotResult, setShotResult] = useState<ConfirmResult | null>(null);
  const [liveResult, setLiveResult] = useState<ConfirmResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [win, setWin] = useState(DEFAULT_WINDOW);
  const raf = useRef<number | null>(null);

  useEffect(() => () => { if (raf.current) cancelAnimationFrame(raf.current); }, []);

  const confirmed = liveResult?.status === "confirmed";

  async function screenshot() {
    if (!proof) return;
    const snap = proof;
    setFrozen(snap);
    setShotResult(null);
    setErr(null);
    setBusy("screenshot");
    const start = performance.now();
    const tick = () => {
      const left = SCREENSHOT_DELAY_MS - (performance.now() - start);
      if (left <= 0) return;
      setCountdown(left);
      raf.current = requestAnimationFrame(tick);
    };
    tick();
    await new Promise((r) => setTimeout(r, SCREENSHOT_DELAY_MS));
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
    setCountdown(null);
    try {
      setShotResult(await submitProof(snap));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function scanLive() {
    if (!proof) return;
    setErr(null);
    setBusy("live");
    try {
      setLiveResult(await submitProof(proof));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function newDelivery() {
    buyer.reset();
    setFrozen(null);
    setShotResult(null);
    setLiveResult(null);
    setErr(null);
  }

  const qrText = proof ? encodeProof(proof) : null;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* BUYER SIDE */}
      <section className="card">
        <div className="mb-3 flex items-center justify-between">
          <span className="pill">Alıcı ekranı</span>
          {buyer.session && <span className="font-mono text-[11px] text-neutral-500">sessionSigner {short(buyer.session.address, 4)}</span>}
        </div>
        <BlockTicker block={block} blockTimeMs={blockTimeMs} error={error} />

        {!buyer.delivery ? (
          <div className="mt-6 space-y-3">
            <p className="text-sm text-neutral-400">
              Tarayıcınız az önce geçici bir oturum anahtarı üretti. Teslimatı başlatınca bu anahtar zincire kaydedilir
              ve {DEMO_AMOUNT_MON} MON depozito kilitlenir.
            </p>
            <button className="btn-primary w-full" disabled={!buyer.session || buyer.creating} onClick={() => buyer.create(win)}>
              {buyer.creating ? "Zincire yazılıyor…" : `1 · Teslimatı Başlat (${DEMO_AMOUNT_MON} MON kilitle · gerçek tx)`}
            </button>
            <WindowPicker value={win} onChange={setWin} />
            {buyer.createError && <p className="text-sm text-rose-400">{buyer.createError}</p>}
          </div>
        ) : (
          <div className="mt-4 flex flex-col items-center gap-3">
            <div className="relative">
              <LiveQR text={frozen && busy === "screenshot" ? encodeProof(frozen) : qrText} dim={busy === "screenshot"} size={240} />
              {countdown !== null && (
                <div className="absolute inset-0 grid place-items-center">
                  <div className="rounded-xl bg-black/80 px-4 py-2 text-center">
                    <div className="text-xs text-neutral-300">📸 ekran görüntüsü · WhatsApp&apos;ta iletiliyor</div>
                    <div className="font-mono text-3xl tabular-nums text-amber-300">{(countdown / 1000).toFixed(1)} s</div>
                  </div>
                </div>
              )}
            </div>
            <div className="w-full font-mono text-[11px] leading-relaxed text-neutral-500">
              <div>teslimat #{buyer.delivery.deliveryId} · pencere {buyer.delivery.maxBlockWindow} blok · imza {signMs ? signMs.toFixed(1) : "…"} ms · gas 0</div>
              <div>QR = sign(chainid, kontrat, #{buyer.delivery.deliveryId}, B={proof ? proof.blockNum.toString() : "…"}, blockhash(B))</div>
              <TxLink hash={buyer.delivery.tx} label={`createDelivery ${buyer.delivery.ms} ms`} />
            </div>
          </div>
        )}
      </section>

      {/* COURIER SIDE */}
      <section className="card">
        <div className="mb-3"><span className="pill">Kurye · tek tıkla gerçek Monad tx</span></div>
        <div className="space-y-3">
          <button className="btn-warn w-full" disabled={!proof || !!busy || confirmed} onClick={screenshot}>
            📸 Ekran Görüntüsü Al & 5 sn Geciktir <span className="opacity-70">(WhatsApp Simülasyonu)</span>
          </button>
          {shotResult && <ResultCard r={shotResult} blockTimeMs={blockTimeMs} />}

          <button className="btn-go w-full" disabled={!proof || !!busy || confirmed} onClick={scanLive}>
            {busy === "live" ? "Zincire gönderiliyor…" : "⚡ Yan Yana Anında Okut"}
          </button>
          {liveResult && <ResultCard r={liveResult} blockTimeMs={blockTimeMs} />}

          {err && <p className="text-sm text-rose-400">{err}</p>}
          {!buyer.delivery && <p className="text-sm text-neutral-500">Önce soldan teslimatı başlatın.</p>}
          {(confirmed || shotResult) && (
            <button className="btn-ghost w-full" onClick={newDelivery} disabled={!!busy}>↻ Yeni teslimat (yeni oturum anahtarı)</button>
          )}
        </div>
      </section>
    </div>
  );
}
