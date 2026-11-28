"use client";

import type { ShaderPresetId } from "@prismdaw/shared";
import { useJamStore } from "@/store/useJamStore";
import { ShaderCanvas } from "@/visuals/ShaderCanvas";

const PRESETS: { id: ShaderPresetId; label: string }[] = [
  { id: "prism-wave", label: "Prism Wave" },
  { id: "neon-tunnel", label: "Neon Tunnel" },
  { id: "plasma-grid", label: "Plasma Grid" },
  { id: "void-pulse", label: "Void Pulse" },
];

export function ShaderPanel() {
  const shaderUniforms = useJamStore((s) => s.shaderUniforms);
  const updateShaderUniforms = useJamStore((s) => s.updateShaderUniforms);

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Audio-Reactive Shader</h2>
          <p className="text-xs text-zinc-400">WebGL2 canvas synced via mutable analyser ref</p>
        </div>
        <select
          value={shaderUniforms.presetId}
          onChange={(e) => updateShaderUniforms({ presetId: e.target.value as ShaderPresetId })}
          aria-label="Shader preset"
          className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-200 focus:border-cyan-500 focus:outline-none"
        >
          {PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label}
            </option>
          ))}
        </select>
      </div>

      <div className="h-52 w-full">
        <ShaderCanvas uniforms={shaderUniforms} />
      </div>

      <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-zinc-400">
          <span>Intensity ({shaderUniforms.intensity.toFixed(2)})</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={shaderUniforms.intensity}
            onChange={(e) => updateShaderUniforms({ intensity: Number(e.target.value) })}
            className="accent-cyan-400"
          />
        </label>

        <label className="flex flex-col gap-1 text-zinc-400">
          <span>Speed ({shaderUniforms.speed.toFixed(2)})</span>
          <input
            type="range"
            min={0.1}
            max={3}
            step={0.1}
            value={shaderUniforms.speed}
            onChange={(e) => updateShaderUniforms({ speed: Number(e.target.value) })}
            className="accent-cyan-400"
          />
        </label>

        <label className="flex flex-col gap-1 text-zinc-400">
          <span>Bass React ({shaderUniforms.bassReactivity.toFixed(2)})</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={shaderUniforms.bassReactivity}
            onChange={(e) => updateShaderUniforms({ bassReactivity: Number(e.target.value) })}
            className="accent-violet-400"
          />
        </label>
      </div>
    </section>
  );
}
