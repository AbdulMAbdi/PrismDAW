"use client";

import { ShaderCanvas } from "@/components/daw/ShaderCanvas";

export function ShaderPanel() {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
      <div>
        <h2 className="text-sm font-semibold text-zinc-100">Audio-Reactive Shader</h2>
        <p className="text-xs text-zinc-400">
          WebGL2 canvas synced via mutable AnalyserNode ref (zero per-frame React re-renders)
        </p>
      </div>

      <ShaderCanvas />
    </section>
  );
}
