"use client";

import { ShaderCanvas } from "@/components/daw/ShaderCanvas";

export function ShaderPanel() {
  return (
    <section className="daw-panel flex flex-col gap-3 rounded-xl p-4">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
        <div className="space-y-0.5">
          <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
            Visualizer
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Real-time frequency &amp; energy response
          </p>
        </div>
      </div>

      <ShaderCanvas />
    </section>
  );
}
