"use client";

import { useEffect, useRef, useState } from "react";
import type { AudioFrequencyBands, ShaderPresetId, ShaderUniforms } from "@prismdaw/shared";
import { getAudioAnalyser } from "@/audio/engineSingleton";
import { useJamStore } from "@/store/useJamStore";

const SHADER_PRESETS: readonly { id: ShaderPresetId; label: string }[] = [
  { id: "prism-wave", label: "Prism Wave" },
  { id: "neon-tunnel", label: "Neon Tunnel" },
  { id: "plasma-grid", label: "Plasma Grid" },
  { id: "void-pulse", label: "Void Pulse" },
];

type WebGLContextType = WebGL2RenderingContext | WebGLRenderingContext;

export interface ShaderCanvasProps {
  className?: string;
  showControls?: boolean;
}

export function ShaderCanvas({ className, showControls = true }: ShaderCanvasProps) {
  const shaderUniforms = useJamStore((s) => s.shaderUniforms);
  const updateShaderUniforms = useJamStore((s) => s.updateShaderUniforms);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const uniformsRef = useRef<ShaderUniforms>(shaderUniforms);
  const bandsRef = useRef<AudioFrequencyBands>({ bass: 0, mid: 0, treble: 0 });
  const [webglStatus, setWebglStatus] = useState<"ready" | "fallback">("ready");

  // Keep latest uniforms synced into a mutable ref so the 60fps loop never re-subscribes
  useEffect(() => {
    uniformsRef.current = shaderUniforms;
  }, [shaderUniforms]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let gl: WebGLContextType | null = null;
    try {
      gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    } catch {
      gl = null;
    }

    if (!gl) {
      // Safe fallback for headless/test environments or browsers without WebGL
      const rafFallback = window.requestAnimationFrame(() => setWebglStatus("fallback"));
      return () => {
        window.cancelAnimationFrame(rafFallback);
      };
    }

    // TODO(ui): compile vertex/fragment shaders per presetId and cache uniform locations
    // TODO(ui): bind full-screen quad vertex buffer (a_position) for fragment shader pass

    const syncCanvasSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    syncCanvasSize();
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncCanvasSize) : null;
    resizeObserver?.observe(canvas);

    let frameId = 0;
    const startMs = performance.now();

    const renderFrame = (nowMs: number) => {
      const elapsedSec = (nowMs - startMs) / 1000;
      const analyser = getAudioAnalyser();
      const bands = analyser ? analyser.getBands() : { bass: 0, mid: 0, treble: 0 };
      bandsRef.current = bands;

      const u = uniformsRef.current;
      // Minimal WebGL clear pass modulated by FFT bands & uniforms until full shader pipeline is wired
      const r = Math.min(1, 0.04 + bands.bass * u.bassReactivity * u.intensity * 0.45);
      const g = Math.min(1, 0.05 + bands.mid * u.midReactivity * u.intensity * 0.35);
      const b = Math.min(
        1,
        0.1 +
          bands.treble * u.trebleReactivity * u.intensity * 0.5 +
          Math.abs(Math.sin(elapsedSec * u.speed + u.colorShift * Math.PI)) * 0.06,
      );

      // TODO(ui): upload u_time, u_resolution, u_bass, u_mid, u_treble, and preset uniforms then gl.drawArrays(...)
      gl.clearColor(r, g, b, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);

      frameId = window.requestAnimationFrame(renderFrame);
    };

    frameId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(frameId);
      resizeObserver?.disconnect();
      // TODO(ui): delete compiled WebGL programs, shaders, and vertex buffers on unmount
    };
  }, []);

  return (
    <div className="flex flex-col gap-3">
      <div className="relative h-52 w-full overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
        {webglStatus === "fallback" ? (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-950 via-violet-950/30 to-cyan-950/30 text-xs text-zinc-400">
            WebGL unavailable — visualizer running in fallback mode
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            className={className ?? "h-full w-full block"}
            aria-label="Audio-reactive WebGL shader canvas"
          />
        )}
      </div>

      {showControls ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-zinc-400">Preset</span>
            <select
              value={shaderUniforms.presetId}
              onChange={(e) =>
                updateShaderUniforms({ presetId: e.target.value as ShaderPresetId })
              }
              aria-label="Shader preset"
              className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-200 focus:border-cyan-500 focus:outline-none"
            >
              {SHADER_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
          </div>

          {/* TODO(ui): add interactive preset polish (fullscreen toggle, live FPS/band meter overlay) */}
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
              <span>Color Shift ({shaderUniforms.colorShift.toFixed(2)})</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={shaderUniforms.colorShift}
                onChange={(e) => updateShaderUniforms({ colorShift: Number(e.target.value) })}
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

            <label className="flex flex-col gap-1 text-zinc-400">
              <span>Mid React ({shaderUniforms.midReactivity.toFixed(2)})</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={shaderUniforms.midReactivity}
                onChange={(e) => updateShaderUniforms({ midReactivity: Number(e.target.value) })}
                className="accent-violet-400"
              />
            </label>

            <label className="flex flex-col gap-1 text-zinc-400">
              <span>Treble React ({shaderUniforms.trebleReactivity.toFixed(2)})</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={shaderUniforms.trebleReactivity}
                onChange={(e) => updateShaderUniforms({ trebleReactivity: Number(e.target.value) })}
                className="accent-violet-400"
              />
            </label>
          </div>
        </div>
      ) : null}
    </div>
  );
}
