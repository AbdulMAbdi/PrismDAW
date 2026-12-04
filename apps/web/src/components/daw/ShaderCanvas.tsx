"use client";

import { useEffect, useRef, useState } from "react";
import type { ShaderPresetId, ShaderUniforms } from "@prismdaw/shared";
import { readAudioFrequencyBands } from "@/audio/engineSingleton";
import { useJamStore } from "@/store/useJamStore";

const SHADER_PRESETS: readonly { id: ShaderPresetId; label: string }[] = [
  { id: "prism-wave", label: "Prism Wave" },
  { id: "neon-tunnel", label: "Neon Tunnel" },
  { id: "plasma-grid", label: "Plasma Grid" },
  { id: "void-pulse", label: "Void Pulse" },
];

type WebGLContextType = WebGL2RenderingContext | WebGLRenderingContext;

interface CompiledPreset {
  program: WebGLProgram;
  aPosition: number;
  uTime: WebGLUniformLocation | null;
  uResolution: WebGLUniformLocation | null;
  uBass: WebGLUniformLocation | null;
  uMid: WebGLUniformLocation | null;
  uTreble: WebGLUniformLocation | null;
  uIntensity: WebGLUniformLocation | null;
  uSpeed: WebGLUniformLocation | null;
  uColorShift: WebGLUniformLocation | null;
}

const VERTEX_SHADER_SOURCE = `
  attribute vec2 a_position;
  void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
  }
`;

const FRAGMENT_HEADER = `
  precision mediump float;
  uniform float u_time;
  uniform vec2 u_resolution;
  uniform float u_bass;
  uniform float u_mid;
  uniform float u_treble;
  uniform float u_intensity;
  uniform float u_speed;
  uniform float u_colorShift;

  vec3 palette(float t) {
    vec3 a = vec3(0.5, 0.5, 0.5);
    vec3 b = vec3(0.5, 0.5, 0.5);
    vec3 c = vec3(1.0, 1.0, 1.0);
    vec3 d = vec3(0.10 + u_colorShift, 0.35 + u_colorShift * 0.5, 0.65);
    return a + b * cos(6.28318 * (c * t + d));
  }
`;

const FRAGMENT_SHADERS: Record<ShaderPresetId, string> = {
  "prism-wave": `
    ${FRAGMENT_HEADER}
    void main() {
      vec2 uv = (gl_FragCoord.xy * 2.0 - u_resolution) / min(u_resolution.x, u_resolution.y);
      float t = u_time * u_speed;
      float wave = sin(uv.x * (4.0 + u_mid * 6.0) + t * 2.0) * (0.2 + u_bass * 0.45);
      float dist = abs(uv.y - wave);
      float glow = (0.03 + u_bass * 0.06) / max(dist, 0.015);
      float shimmer = sin(uv.x * 14.0 - t * 4.0) * 0.5 + 0.5;
      vec3 col = palette(uv.x * 0.35 + t * 0.12 + u_treble * 0.3) * glow * (0.45 + u_intensity);
      col += vec3(0.15, 0.45, 0.75) * shimmer * u_treble * 0.25;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
  "neon-tunnel": `
    ${FRAGMENT_HEADER}
    void main() {
      vec2 uv = (gl_FragCoord.xy * 2.0 - u_resolution) / min(u_resolution.x, u_resolution.y);
      float t = u_time * u_speed;
      float r = length(uv);
      float a = atan(uv.y, uv.x);
      float rings = sin(10.0 / max(r, 0.08) - t * 3.5 + u_bass * 4.0);
      float rays = cos(a * 6.0 + t + u_mid * 3.0);
      float mask = smoothstep(0.15, 0.95, abs(rings * rays));
      vec3 col = palette(r * 0.8 - t * 0.2 + u_treble * 0.25) * mask * (0.4 + u_intensity + u_bass * 0.8);
      col *= smoothstep(1.8, 0.05, r);
      gl_FragColor = vec4(col, 1.0);
    }
  `,
  "plasma-grid": `
    ${FRAGMENT_HEADER}
    void main() {
      vec2 uv = (gl_FragCoord.xy * 2.0 - u_resolution) / min(u_resolution.x, u_resolution.y);
      float t = u_time * u_speed;
      vec2 grid = fract(uv * (3.5 + u_bass * 2.5) + vec2(t * 0.2, -t * 0.15)) - 0.5;
      float line = 0.025 / max(min(abs(grid.x), abs(grid.y)), 0.012);
      float plasma = sin(uv.x * 3.0 + t) + cos(uv.y * 3.0 - t * 1.2) + sin((uv.x + uv.y) * 2.5 + u_mid * 4.0);
      vec3 col = palette(plasma * 0.2 + t * 0.1) * (0.25 + line * 0.22 * (0.5 + u_treble + u_intensity));
      gl_FragColor = vec4(col, 1.0);
    }
  `,
  "void-pulse": `
    ${FRAGMENT_HEADER}
    void main() {
      vec2 uv = (gl_FragCoord.xy * 2.0 - u_resolution) / min(u_resolution.x, u_resolution.y);
      float t = u_time * u_speed;
      float r = length(uv);
      float pulseRadius = 0.35 + u_bass * 0.45 + sin(t * 2.0) * 0.05;
      float ring = 0.035 / max(abs(r - pulseRadius), 0.014);
      float aura = exp(-r * (2.2 - u_mid * 0.9)) * (0.35 + u_treble * 0.8);
      vec3 col = palette(r * 0.6 - t * 0.15) * (ring * (0.4 + u_intensity) + aura);
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

function compileShader(
  gl: WebGLContextType,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createPresetProgram(
  gl: WebGLContextType,
  vertexShader: WebGLShader,
  fragmentSource: string,
): CompiledPreset | null {
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  if (!fragmentShader) return null;

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(fragmentShader);
    return null;
  }

  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  // Fragment shader is linked into program and can be flagged for deletion immediately
  gl.deleteShader(fragmentShader);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  return {
    program,
    aPosition: gl.getAttribLocation(program, "a_position"),
    uTime: gl.getUniformLocation(program, "u_time"),
    uResolution: gl.getUniformLocation(program, "u_resolution"),
    uBass: gl.getUniformLocation(program, "u_bass"),
    uMid: gl.getUniformLocation(program, "u_mid"),
    uTreble: gl.getUniformLocation(program, "u_treble"),
    uIntensity: gl.getUniformLocation(program, "u_intensity"),
    uSpeed: gl.getUniformLocation(program, "u_speed"),
    uColorShift: gl.getUniformLocation(program, "u_colorShift"),
  };
}

export interface ShaderCanvasProps {
  className?: string;
  showControls?: boolean;
}

export function ShaderCanvas({ className, showControls = true }: ShaderCanvasProps) {
  const shaderUniforms = useJamStore((s) => s.shaderUniforms);
  const updateShaderUniforms = useJamStore((s) => s.updateShaderUniforms);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const uniformsRef = useRef<ShaderUniforms>(shaderUniforms);

  // Direct DOM refs for 60fps overlay updates without React re-renders
  const fpsRef = useRef<HTMLSpanElement | null>(null);
  const bassBarRef = useRef<HTMLDivElement | null>(null);
  const midBarRef = useRef<HTMLDivElement | null>(null);
  const trebleBarRef = useRef<HTMLDivElement | null>(null);

  const [webglStatus, setWebglStatus] = useState<"ready" | "fallback">("ready");
  const [showOverlay, setShowOverlay] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Keep latest uniforms synced into a mutable ref so the 60fps loop never re-subscribes
  useEffect(() => {
    uniformsRef.current = shaderUniforms;
  }, [shaderUniforms]);

  // Track fullscreen state changes (including Escape key exit)
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  const handleToggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      await document.exitFullscreen();
    } else if (typeof el.requestFullscreen === "function") {
      await el.requestFullscreen();
    }
  };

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
      const rafFallback = window.requestAnimationFrame(() => setWebglStatus("fallback"));
      return () => {
        window.cancelAnimationFrame(rafFallback);
      };
    }

    // 1. Compile shared vertex shader & per-preset fragment programs
    const vertexShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
    const programs = new Map<ShaderPresetId, CompiledPreset>();

    if (vertexShader) {
      for (const preset of SHADER_PRESETS) {
        const compiled = createPresetProgram(gl, vertexShader, FRAGMENT_SHADERS[preset.id]);
        if (compiled) {
          programs.set(preset.id, compiled);
        }
      }
      gl.deleteShader(vertexShader);
    }

    // 2. Create & bind full-screen quad vertex buffer (TRIANGLE_STRIP)
    const quadBuffer = gl.createBuffer();
    if (quadBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW,
      );
    }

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
    let activePresetId: ShaderPresetId | null = null;
    let frameCount = 0;
    let lastFpsSampleMs = performance.now();
    const startMs = lastFpsSampleMs;

    const renderFrame = (nowMs: number) => {
      const elapsedSec = (nowMs - startMs) / 1000;
      const bands = readAudioFrequencyBands();
      const u = uniformsRef.current;

      // Update FPS & band meter DOM refs directly (zero React re-renders)
      frameCount += 1;
      if (nowMs - lastFpsSampleMs >= 500) {
        const fps = Math.round((frameCount * 1000) / (nowMs - lastFpsSampleMs));
        if (fpsRef.current) fpsRef.current.textContent = `${fps} FPS`;
        frameCount = 0;
        lastFpsSampleMs = nowMs;
      }
      if (bassBarRef.current) bassBarRef.current.style.width = `${Math.round(bands.bass * 100)}%`;
      if (midBarRef.current) midBarRef.current.style.width = `${Math.round(bands.mid * 100)}%`;
      if (trebleBarRef.current) {
        trebleBarRef.current.style.width = `${Math.round(bands.treble * 100)}%`;
      }

      const preset = programs.get(u.presetId) ?? programs.get("prism-wave");
      if (preset && quadBuffer) {
        if (activePresetId !== u.presetId) {
          gl.useProgram(preset.program);
          gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
          if (preset.aPosition >= 0) {
            gl.enableVertexAttribArray(preset.aPosition);
            gl.vertexAttribPointer(preset.aPosition, 2, gl.FLOAT, false, 0, 0);
          }
          activePresetId = u.presetId;
        }

        // 3. Upload uniforms and draw full-screen quad
        gl.uniform1f(preset.uTime, elapsedSec);
        gl.uniform2f(preset.uResolution, canvas.width, canvas.height);
        gl.uniform1f(preset.uBass, bands.bass * u.bassReactivity);
        gl.uniform1f(preset.uMid, bands.mid * u.midReactivity);
        gl.uniform1f(preset.uTreble, bands.treble * u.trebleReactivity);
        gl.uniform1f(preset.uIntensity, u.intensity);
        gl.uniform1f(preset.uSpeed, u.speed);
        gl.uniform1f(preset.uColorShift, u.colorShift);

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else {
        gl.clearColor(0.04, 0.05, 0.09, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }

      frameId = window.requestAnimationFrame(renderFrame);
    };

    frameId = window.requestAnimationFrame(renderFrame);

    // 4. Clean up WebGL resources on unmount
    return () => {
      window.cancelAnimationFrame(frameId);
      resizeObserver?.disconnect();
      for (const compiled of programs.values()) {
        gl.deleteProgram(compiled.program);
      }
      programs.clear();
      if (quadBuffer) {
        gl.deleteBuffer(quadBuffer);
      }
    };
  }, []);

  return (
    <div className="flex flex-col gap-3">
      <div
        ref={containerRef}
        className="relative h-52 w-full overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-control)]"
      >
        {webglStatus === "fallback" ? (
          <div className="flex h-full w-full items-center justify-center bg-[var(--bg-control)] text-xs text-[var(--text-muted)]">
            WebGL unavailable — visualizer running in fallback mode
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            className={className ?? "block h-full w-full"}
            aria-label="Audio-reactive WebGL shader canvas"
          />
        )}

        {/* Live FPS & Band Meter Overlay */}
        {showOverlay && webglStatus === "ready" ? (
          <div className="pointer-events-none absolute top-2 left-2 flex flex-col gap-1.5 rounded-md border border-white/10 bg-black/70 px-2.5 py-2 font-mono text-[10px] text-slate-200 shadow-sm backdrop-blur-sm">
            <span ref={fpsRef} className="font-semibold" style={{ color: "var(--accent-primary)" }}>
              60 FPS
            </span>
            <div className="flex items-center gap-1.5">
              <span className="w-7 text-slate-400">BAS</span>
              <div className="relative h-1.5 w-16 overflow-hidden rounded-full border border-white/10 bg-gradient-to-r from-cyan-500/20 via-white/10 to-white/5">
                <div
                  ref={bassBarRef}
                  className="h-full min-w-[3px] rounded-full bg-gradient-to-r from-cyan-500 via-cyan-400 to-sky-200 shadow-[0_0_6px_rgba(34,211,238,0.45)]"
                  style={{ width: "0%" }}
                />
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-7 text-slate-400">MID</span>
              <div className="relative h-1.5 w-16 overflow-hidden rounded-full border border-white/10 bg-gradient-to-r from-violet-500/20 via-white/10 to-white/5">
                <div
                  ref={midBarRef}
                  className="h-full min-w-[3px] rounded-full bg-gradient-to-r from-violet-500 via-violet-400 to-fuchsia-200 shadow-[0_0_6px_rgba(167,139,250,0.45)]"
                  style={{ width: "0%" }}
                />
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-7 text-slate-400">TRB</span>
              <div className="relative h-1.5 w-16 overflow-hidden rounded-full border border-white/10 bg-gradient-to-r from-amber-500/20 via-white/10 to-white/5">
                <div
                  ref={trebleBarRef}
                  className="h-full min-w-[3px] rounded-full bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-200 shadow-[0_0_6px_rgba(251,191,36,0.45)]"
                  style={{ width: "0%" }}
                />
              </div>
            </div>
          </div>
        ) : null}

        {/* Top-Right Quick Actions (HUD Toggle & Fullscreen) */}
        <div className="absolute top-2 right-2 flex items-center gap-1.5">
          {webglStatus === "ready" ? (
            <button
              type="button"
              aria-pressed={showOverlay}
              onClick={() => setShowOverlay((prev) => !prev)}
              className="rounded border border-white/20 bg-black/70 px-2 py-0.5 text-[10px] font-medium text-slate-200 backdrop-blur-sm transition hover:border-white/45 hover:text-white"
            >
              {showOverlay ? "Hide HUD" : "Show HUD"}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            className="rounded border border-white/20 bg-black/70 px-2 py-0.5 text-[10px] font-medium text-slate-200 backdrop-blur-sm transition hover:border-cyan-400 hover:text-cyan-200"
          >
            {isFullscreen ? "Exit" : "Fullscreen"}
          </button>
        </div>
      </div>

      {showControls ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Shader Preset
            </span>
            <select
              value={shaderUniforms.presetId}
              onChange={(e) =>
                updateShaderUniforms({ presetId: e.target.value as ShaderPresetId })
              }
              aria-label="Shader preset"
              className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
            >
              {SHADER_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
            <label className="flex flex-col gap-1.5 text-[var(--text-secondary)]">
              <span className="flex items-center justify-between">
                <span>Intensity</span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  {shaderUniforms.intensity.toFixed(2)}
                </span>
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={shaderUniforms.intensity}
                onChange={(e) => updateShaderUniforms({ intensity: Number(e.target.value) })}
                className="daw-range"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-[var(--text-secondary)]">
              <span className="flex items-center justify-between">
                <span>Speed</span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  {shaderUniforms.speed.toFixed(2)}
                </span>
              </span>
              <input
                type="range"
                min={0.1}
                max={3}
                step={0.1}
                value={shaderUniforms.speed}
                onChange={(e) => updateShaderUniforms({ speed: Number(e.target.value) })}
                className="daw-range"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-[var(--text-secondary)]">
              <span className="flex items-center justify-between">
                <span>Color Shift</span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  {shaderUniforms.colorShift.toFixed(2)}
                </span>
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={shaderUniforms.colorShift}
                onChange={(e) => updateShaderUniforms({ colorShift: Number(e.target.value) })}
                className="daw-range"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-[var(--text-secondary)]">
              <span className="flex items-center justify-between">
                <span>Bass React</span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  {shaderUniforms.bassReactivity.toFixed(2)}
                </span>
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={shaderUniforms.bassReactivity}
                onChange={(e) => updateShaderUniforms({ bassReactivity: Number(e.target.value) })}
                className="daw-range daw-range-secondary"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-[var(--text-secondary)]">
              <span className="flex items-center justify-between">
                <span>Mid React</span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  {shaderUniforms.midReactivity.toFixed(2)}
                </span>
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={shaderUniforms.midReactivity}
                onChange={(e) => updateShaderUniforms({ midReactivity: Number(e.target.value) })}
                className="daw-range daw-range-secondary"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-[var(--text-secondary)]">
              <span className="flex items-center justify-between">
                <span>Treble React</span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  {shaderUniforms.trebleReactivity.toFixed(2)}
                </span>
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={shaderUniforms.trebleReactivity}
                onChange={(e) => updateShaderUniforms({ trebleReactivity: Number(e.target.value) })}
                className="daw-range daw-range-secondary"
              />
            </label>
          </div>
        </div>
      ) : null}
    </div>
  );
}