"use client";

import { DEFAULT_WINDOW, verifiedCodeUrl, CONTRACT } from "@/lib/config";
import { short } from "@/lib/proof";
import { useLiveBlock } from "./hooks";
import CameraMode from "./CameraMode";

export default function App() {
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

      <CameraMode live={live} />

      <footer className="mt-10 border-t border-white/10 pt-4 text-center text-xs text-neutral-500">
        <a href={verifiedCodeUrl} target="_blank" rel="noreferrer" className="font-mono text-neutral-400 hover:text-white">
          {short(CONTRACT, 4)} · MonadVision ✓
        </a>
      </footer>
    </div>
  );
}
