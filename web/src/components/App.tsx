"use client";

import { useState } from "react";
import { CONTRACT, DEFAULT_WINDOW, addressUrl, verifiedCodeUrl } from "@/lib/config";
import { useLiveBlock } from "./hooks";
import TryNow from "./TryNow";
import CameraMode from "./CameraMode";

type Tab = "try" | "camera";

export default function App() {
  const [tab, setTab] = useState<Tab>("try");
  const live = useLiveBlock();

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:py-10">
      <header className="mb-6">
        <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.25em] text-[#a594ff]">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[#836EF9]" /> Monad Testnet · 10143
        </div>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          TESLİM <span className="text-neutral-500">—</span> Canlı Blok-Hash Teslimat Kanıtı
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-neutral-400">
          Alıcının ekranı her Monad bloğunun hash&apos;ini oturum anahtarıyla imzalayıp QR&apos;a basar. Kurye okutunca kontrat
          bloğun gerçek, imzanın doğru ve kanıtın en fazla {DEFAULT_WINDOW} blok (~3.7 sn) yaşında olduğunu zincir üstünde
          doğrular ve ödemeyi anında serbest bırakır. Sonradan iletilen ekran görüntüsü pencereyi kaçırır ve reddedilir.
        </p>
      </header>

      <nav className="mb-5 flex gap-2">
        <button className={tab === "try" ? "seg seg-on" : "seg"} onClick={() => setTab("try")}>⚡ Hemen Dene · tek cihaz</button>
        <button className={tab === "camera" ? "seg seg-on" : "seg"} onClick={() => setTab("camera")}>📷 2 Telefon · Canlı Kamera</button>
      </nav>

      {tab === "try" ? <TryNow live={live} /> : <CameraMode live={live} />}

      <footer className="mt-10 space-y-3 border-t border-white/10 pt-5 text-xs leading-relaxed text-neutral-500">
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <span>TeslimProof kontratı:</span>
          <a className="font-mono text-neutral-300 underline decoration-dotted underline-offset-4" href={addressUrl(CONTRACT)} target="_blank" rel="noreferrer">{CONTRACT} ↗ Monadscan</a>
          <a className="text-neutral-300 underline decoration-dotted underline-offset-4" href={verifiedCodeUrl} target="_blank" rel="noreferrer">doğrulanmış kaynak kod (Sourcify / MonadVision) ↗</a>
        </div>
        <p>
          <b className="text-neutral-300">Dürüst not · demo kapsamı:</b> Tüm işlemler gerçek Monad Testnet tx&apos;leridir. Cüzdan
          sürtünmesini kaldırmak için depozitoyu ve kurye tx&apos;ini sunucudaki test cüzdanı gönderir (kurye adresi de bu cüzdandır,
          ödeme ona döner). Teslimat kanıtını üreten imza ise yalnızca sizin tarayıcınızda üretilen geçici oturum anahtarından gelir;
          sunucu bu anahtarı hiç görmez.
        </p>
        <p>
          <b className="text-neutral-300">Sınır:</b> TESLİM, sonradan iletilen ekran görüntüsünü / kaydı durdurur. Canlı görüntülü
          görüşmeyle QR&apos;ın gerçek zamanlı aktarılması ({DEFAULT_WINDOW} blok penceresi içinde kalırsa) tek başına engellenmez;
          bu, ek konum/yakınlık sinyali gerektirir.
        </p>
      </footer>
    </div>
  );
}
