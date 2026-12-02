"use client";

import { ShaderCanvas } from "@/components/daw/ShaderCanvas";

export function ShaderPanel() {
  return (
    <section className="daw-panel flex flex-col gap-3 rounded-xl p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
            Audio-Reactive Visualizer
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            WebGL2 shader pipeline synced via mutable AnalyserNode ref
          </p>
        </div>
      </div>

      <ShaderCanvas />
    </section>
  );
}
