"use client";

import { verifiedCodeUrl, CONTRACT } from "@/lib/config";
import { short } from "@/lib/proof";
import { useLiveBlock } from "./hooks";
import CameraMode from "./CameraMode";

export default function App() {
  const live = useLiveBlock();
  const { block, blockTimeMs, error } = live;

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col justify-between px-4 py-3">
      <header className="flex h-9 items-center justify-between">
        <span className="text-lg font-bold tracking-tight text-white">TESLİM</span>
        <span className="flex items-center gap-2 font-mono text-xs tabular-nums text-neutral-400">
          <span className={`h-2 w-2 rounded-full ${error ? "bg-amber-400" : "animate-pulse bg-[#836EF9]"}`} />
          <span key={block?.number.toString()} className="tick text-neutral-100">#{block ? block.number.toString() : "…"}</span>
          <span>~{blockTimeMs ? Math.round(blockTimeMs) : 305}ms</span>
        </span>
      </header>

      <main className="flex flex-1 flex-col py-2">
        <CameraMode live={live} />
      </main>

      <footer className="pt-1 text-center">
        <a href={verifiedCodeUrl} target="_blank" rel="noreferrer" className="font-mono text-[11px] text-neutral-500 hover:text-white">
          {short(CONTRACT, 4)} · MonadVision ✓
        </a>
      </footer>
    </div>
  );
}
