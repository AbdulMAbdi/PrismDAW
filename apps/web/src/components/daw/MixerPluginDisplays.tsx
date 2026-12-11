"use client";

import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { prismBeatLoopLengthToBeats } from "@prismdaw/shared";
import type {
  DelayPluginParams,
  EqPluginParams,
  LimiterPluginParams,
  PrismBeatParams,
  ReverbPluginParams,
  SoftClipperPluginParams,
} from "@prismdaw/shared";
import { readMixerLimiterReductionDb } from "@/audio/engineSingleton";
import { evaluatePrismBeatCurve } from "@/audio/prismBeatCurve";
import { useJamStore } from "@/store/useJamStore";

const DISPLAY_FRAME_CLASS =
  "relative overflow-hidden rounded-lg border border-white/10 bg-[#080c13] shadow-[inset_0_2px_10px_rgba(0,0,0,0.68)] select-none";

const EQ_MIN_HZ = 20;
const EQ_MAX_HZ = 20000;
const EQ_LOG_SPAN = Math.log10(EQ_MAX_HZ / EQ_MIN_HZ);

function freqToNormX(hz: number): number {
  const clamped = Math.max(EQ_MIN_HZ, Math.min(EQ_MAX_HZ, hz));
  return Math.log10(clamped / EQ_MIN_HZ) / EQ_LOG_SPAN;
}

function normXToFreq(normX: number): number {
  const clamped = Math.max(0, Math.min(1, normX));
  return EQ_MIN_HZ * Math.pow(10, clamped * EQ_LOG_SPAN);
}

/**
 * Lightweight musical 3-band EQ magnitude approximation (in dB) matching
 * Low Shelf (100Hz), Mid Peaking (midFreqHz, Q=1.1), and High Shelf (8kHz).
 */
function evaluateEqResponseDb(hz: number, params: EqPluginParams): number {
  // Low shelf transition around 100 Hz
  const lowRatio = hz / 100;
  const lowWeight = 1 / (1 + Math.pow(lowRatio, 2.2));
  const lowDb = params.lowGainDb * lowWeight;

  // Mid peaking bell in log-frequency space
  const octDist = Math.log2(Math.max(20, hz) / Math.max(250, params.midFreqHz));
  const midWeight = Math.exp(-(octDist * octDist) / 0.65);
  const midDb = params.midGainDb * midWeight;

  // High shelf transition around 8000 Hz
  const highRatio = 8000 / Math.max(20, hz);
  const highWeight = 1 / (1 + Math.pow(highRatio, 2.2));
  const highDb = params.highGainDb * highWeight;

  return Math.max(-15, Math.min(15, lowDb + midDb + highDb));
}

export function EqHardwareDisplay({
  params,
  onChange,
}: {
  params: EqPluginParams;
  onChange: (patch: Partial<EqPluginParams>) => void;
}) {
  const gradId = useId();
  const [draggingBand, setDraggingBand] = useState<"low" | "mid" | "high" | null>(null);

  const width = 260;
  const height = 94;
  const padX = 8;
  const padY = 10;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;
  const centerY = padY + plotH / 2;

  const dbToY = (db: number) => {
    const clamped = Math.max(-13.5, Math.min(13.5, db));
    return centerY - (clamped / 13.5) * (plotH / 2);
  };

  const { curvePath, fillPath } = useMemo(() => {
    const samples = 72;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= samples; i += 1) {
      const t = i / samples;
      const hz = normXToFreq(t);
      const db = evaluateEqResponseDb(hz, params);
      const x = padX + t * plotW;
      const y = centerY - (Math.max(-13.5, Math.min(13.5, db)) / 13.5) * (plotH / 2);
      pts.push([x, y]);
    }
    const line = pts
      .map(([x, y], idx) => `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(" ");
    const fill = `${line} L${(padX + plotW).toFixed(1)},${centerY.toFixed(1)} L${padX.toFixed(1)},${centerY.toFixed(1)} Z`;
    return { curvePath: line, fillPath: fill };
  }, [centerY, padX, params, plotH, plotW]);

  const lowX = padX + freqToNormX(100) * plotW;
  const lowY = dbToY(params.lowGainDb);
  const midX = padX + freqToNormX(params.midFreqHz) * plotW;
  const midY = dbToY(params.midGainDb);
  const highX = padX + freqToNormX(8000) * plotW;
  const highY = dbToY(params.highGainDb);

  const updateBandFromPointer = (
    band: "low" | "mid" | "high",
    svg: SVGSVGElement | null,
    clientX: number,
    clientY: number,
  ) => {
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const svgX = ((clientX - rect.left) / rect.width) * width;
    const svgY = ((clientY - rect.top) / rect.height) * height;

    const normY = (centerY - svgY) / (plotH / 2);
    const rawDb = Math.max(-12, Math.min(12, normY * 12));
    const snappedDb = Math.round(rawDb * 2) / 2;

    if (band === "low") {
      onChange({ lowGainDb: snappedDb });
    } else if (band === "high") {
      onChange({ highGainDb: snappedDb });
    } else {
      const normX = (svgX - padX) / plotW;
      const rawHz = normXToFreq(normX);
      const clampedHz = Math.max(250, Math.min(4000, Math.round(rawHz / 25) * 25));
      onChange({ midFreqHz: clampedHz, midGainDb: snappedDb });
    }
  };

  const handleNodePointerDown = (
    band: "low" | "mid" | "high",
    event: PointerEvent<SVGCircleElement>,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore
    }
    setDraggingBand(band);
    updateBandFromPointer(band, event.currentTarget.ownerSVGElement, event.clientX, event.clientY);
  };

  const handleNodePointerMove = (
    band: "low" | "mid" | "high",
    event: PointerEvent<SVGCircleElement>,
  ) => {
    if (draggingBand !== band) return;
    event.preventDefault();
    updateBandFromPointer(band, event.currentTarget.ownerSVGElement, event.clientX, event.clientY);
  };

  const handleNodePointerUp = (event: PointerEvent<SVGCircleElement>) => {
    setDraggingBand(null);
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore
    }
  };

  return (
    <div className={DISPLAY_FRAME_CLASS}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[92px] w-full touch-none"
        aria-label="Prism EQ 3-band interactive curve"
      >
        <defs>
          <linearGradient id={`${gradId}-stroke`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#22d3ee" />
            <stop offset="50%" stopColor="#a78bfa" />
            <stop offset="100%" stopColor="#f59e0b" />
          </linearGradient>
          <linearGradient id={`${gradId}-fill`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.22" />
            <stop offset="50%" stopColor="#a78bfa" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.22" />
          </linearGradient>
        </defs>

        {/* Subtle Log-Frequency Grid */}
        {[100, 1000, 10000].map((hz) => {
          const x = padX + freqToNormX(hz) * plotW;
          return (
            <g key={hz}>
              <line
                x1={x}
                y1={padY}
                x2={x}
                y2={height - padY}
                stroke="#ffffff"
                strokeOpacity="0.08"
                strokeDasharray="2 3"
              />
              <text
                x={x + 2}
                y={height - 2.5}
                fill="#94a3b8"
                fillOpacity="0.55"
                fontSize="7"
                fontFamily="monospace"
              >
                {hz >= 1000 ? `${hz / 1000}k` : `${hz}`}
              </text>
            </g>
          );
        })}

        {/* 0 dB & ±6 dB Guides */}
        <line
          x1={padX}
          y1={centerY}
          x2={width - padX}
          y2={centerY}
          stroke="#ffffff"
          strokeOpacity="0.16"
        />
        <line
          x1={padX}
          y1={dbToY(6)}
          x2={width - padX}
          y2={dbToY(6)}
          stroke="#ffffff"
          strokeOpacity="0.06"
          strokeDasharray="2 3"
        />
        <line
          x1={padX}
          y1={dbToY(-6)}
          x2={width - padX}
          y2={dbToY(-6)}
          stroke="#ffffff"
          strokeOpacity="0.06"
          strokeDasharray="2 3"
        />

        {/* Response Curve + Soft Fill */}
        <path d={fillPath} fill={`url(#${gradId}-fill)`} />
        <path
          d={curvePath}
          fill="none"
          stroke={`url(#${gradId}-stroke)`}
          strokeWidth="2"
          strokeLinecap="round"
        />

        {/* Draggable Low Node (Cyan) */}
        <circle
          cx={lowX}
          cy={lowY}
          r={draggingBand === "low" ? 6.5 : 5}
          fill="#22d3ee"
          stroke="#080c13"
          strokeWidth="1.5"
          className="cursor-ns-resize transition-[r]"
          style={{ filter: "drop-shadow(0 0 5px rgba(34,211,238,0.75))" }}
          onPointerDown={(e) => handleNodePointerDown("low", e)}
          onPointerMove={(e) => handleNodePointerMove("low", e)}
          onPointerUp={handleNodePointerUp}
          onPointerCancel={handleNodePointerUp}
        />

        {/* Draggable Mid Node (Violet, 2D) */}
        <circle
          cx={midX}
          cy={midY}
          r={draggingBand === "mid" ? 6.5 : 5}
          fill="#a78bfa"
          stroke="#080c13"
          strokeWidth="1.5"
          className="cursor-move transition-[r]"
          style={{ filter: "drop-shadow(0 0 5px rgba(167,139,250,0.75))" }}
          onPointerDown={(e) => handleNodePointerDown("mid", e)}
          onPointerMove={(e) => handleNodePointerMove("mid", e)}
          onPointerUp={handleNodePointerUp}
          onPointerCancel={handleNodePointerUp}
        />

        {/* Draggable High Node (Amber) */}
        <circle
          cx={highX}
          cy={highY}
          r={draggingBand === "high" ? 6.5 : 5}
          fill="#f59e0b"
          stroke="#080c13"
          strokeWidth="1.5"
          className="cursor-ns-resize transition-[r]"
          style={{ filter: "drop-shadow(0 0 5px rgba(245,158,11,0.75))" }}
          onPointerDown={(e) => handleNodePointerDown("high", e)}
          onPointerMove={(e) => handleNodePointerMove("high", e)}
          onPointerUp={handleNodePointerUp}
          onPointerCancel={handleNodePointerUp}
        />
      </svg>
    </div>
  );
}

export function LimiterHardwareDisplay({
  insertId,
  slotId,
  params,
}: {
  insertId: number;
  slotId: string;
  params: LimiterPluginParams;
}) {
  const isPlaying = useJamStore((s) => s.transport.isPlaying);
  const grBarRef = useRef<SVGRectElement | null>(null);
  const grTextRef = useRef<SVGTextElement | null>(null);

  const width = 260;
  const height = 94;
  const padL = 14;
  const padR = 34; // Space for vertical GR meter on the right
  const padY = 10;
  const plotW = width - padL - padR;
  const plotH = height - padY * 2;
  const minDb = -48;
  const maxDb = 0;

  const dbToX = (db: number) => padL + ((db - minDb) / (maxDb - minDb)) * plotW;
  const dbToY = (db: number) =>
    padY + plotH - ((Math.max(minDb, Math.min(maxDb, db)) - minDb) / (maxDb - minDb)) * plotH;

  const { transferPath, areaPath, kneeX, kneeY } = useMemo(() => {
    const pts: Array<[number, number]> = [];
    const samples = 48;
    const knee = 6;
    for (let i = 0; i <= samples; i += 1) {
      const inDb = minDb + (i / samples) * (maxDb - minDb);
      let outDb = inDb;
      const over = inDb - params.thresholdDb;
      if (over > knee / 2) {
        outDb = params.thresholdDb + over / Math.max(1, params.ratio);
      } else if (over > -knee / 2) {
        const t = (over + knee / 2) / knee;
        outDb = inDb + ((1 / Math.max(1, params.ratio) - 1) * knee * t * t) / 2;
      }
      outDb = Math.max(minDb, Math.min(maxDb, outDb + params.makeupGainDb * 0.5));
      pts.push([dbToX(inDb), dbToY(outDb)]);
    }
    const line = pts
      .map(([x, y], idx) => `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(" ");
    const area = `${line} L${(padL + plotW).toFixed(1)},${(padY + plotH).toFixed(1)} L${padL.toFixed(1)},${(padY + plotH).toFixed(1)} Z`;
    return {
      transferPath: line,
      areaPath: area,
      kneeX: dbToX(params.thresholdDb),
      kneeY: dbToY(params.thresholdDb + params.makeupGainDb * 0.5),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.makeupGainDb, params.ratio, params.thresholdDb]);

  // Animate live Gain Reduction bar ONLY while playing and this expanded display is mounted
  useEffect(() => {
    if (!isPlaying) {
      if (grBarRef.current) grBarRef.current.setAttribute("height", "0");
      if (grTextRef.current) grTextRef.current.textContent = "0dB";
      return;
    }

    let rafId = 0;
    let smoothed = 0;
    const tick = () => {
      const reductionDb = Math.abs(readMixerLimiterReductionDb(insertId, slotId));
      smoothed = smoothed * 0.72 + reductionDb * 0.28;
      const norm = Math.max(0, Math.min(1, smoothed / 24));
      if (grBarRef.current) {
        grBarRef.current.setAttribute("height", (norm * plotH).toFixed(1));
      }
      if (grTextRef.current) {
        grTextRef.current.textContent = smoothed > 0.2 ? `-${smoothed.toFixed(0)}dB` : "0dB";
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [insertId, isPlaying, plotH, slotId]);

  const meterX = width - 22;

  return (
    <div className={DISPLAY_FRAME_CLASS}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[92px] w-full"
        aria-label="Prism Limiter transfer curve and gain reduction meter"
      >
        {/* Subtle dB grid */}
        {[-36, -24, -12].map((db) => (
          <g key={db}>
            <line
              x1={dbToX(db)}
              y1={padY}
              x2={dbToX(db)}
              y2={padY + plotH}
              stroke="#ffffff"
              strokeOpacity="0.06"
            />
            <line
              x1={padL}
              y1={dbToY(db)}
              x2={padL + plotW}
              y2={dbToY(db)}
              stroke="#ffffff"
              strokeOpacity="0.06"
            />
          </g>
        ))}

        {/* Dashed 1:1 Reference Line */}
        <line
          x1={padL}
          y1={padY + plotH}
          x2={padL + plotW}
          y2={padY}
          stroke="#94a3b8"
          strokeOpacity="0.28"
          strokeDasharray="3 3"
        />

        {/* Threshold Vertical Guide */}
        <line
          x1={kneeX}
          y1={padY}
          x2={kneeX}
          y2={padY + plotH}
          stroke="#22d3ee"
          strokeOpacity="0.25"
          strokeDasharray="2 2"
        />

        {/* Transfer Curve */}
        <path d={areaPath} fill="#22d3ee" fillOpacity="0.12" />
        <path
          d={transferPath}
          fill="none"
          stroke="#22d3ee"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle
          cx={kneeX}
          cy={kneeY}
          r="3.5"
          fill="#22d3ee"
          stroke="#080c13"
          strokeWidth="1.2"
        />

        {/* Slim Vertical GR Meter on Right Edge */}
        <text
          x={meterX + 5}
          y={8}
          textAnchor="middle"
          fill="#94a3b8"
          fillOpacity="0.7"
          fontSize="6.5"
          fontFamily="monospace"
        >
          GR
        </text>
        <rect
          x={meterX}
          y={padY}
          width={10}
          height={plotH}
          rx={2}
          fill="#ffffff"
          fillOpacity="0.06"
          stroke="#ffffff"
          strokeOpacity="0.1"
        />
        <rect
          ref={grBarRef}
          x={meterX + 1}
          y={padY}
          width={8}
          height={0}
          rx={1.5}
          fill="#f59e0b"
        />
        <text
          ref={grTextRef}
          x={meterX + 5}
          y={height - 1.5}
          textAnchor="middle"
          fill="#f59e0b"
          fontSize="6.5"
          fontFamily="monospace"
        >
          0dB
        </text>
      </svg>
    </div>
  );
}

export function DelayHardwareDisplay({ params }: { params: DelayPluginParams }) {
  const width = 260;
  const height = 92;
  const padX = 12;
  const padY = 12;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const spacingBeats =
    params.division === "1/4"
      ? 1.0
      : params.division === "1/8D"
        ? 0.75
        : params.division === "1/8"
          ? 0.5
          : 0.25;

  const totalBeats = 4;
  const toneNorm = Math.max(0, Math.min(1, (params.toneHz - 400) / (12000 - 400)));
  // Shift tap tint smoothly from warm amber (dark tone) to crisp cyan (bright tone)
  const tapColor = toneNorm > 0.55 ? "#22d3ee" : toneNorm > 0.25 ? "#a78bfa" : "#f59e0b";

  const taps: Array<{ x: number; h: number; opacity: number; isDry: boolean }> = [];
  // Dry impulse at beat 0
  taps.push({ x: padX, h: plotH * 0.85, opacity: 0.9, isDry: true });

  const maxTaps = Math.floor(totalBeats / spacingBeats);
  for (let i = 1; i <= Math.min(16, maxTaps); i += 1) {
    const beatPos = i * spacingBeats;
    if (beatPos > totalBeats) break;
    const decay = Math.pow(Math.max(0.05, params.feedback), i - 1);
    const barHeight = Math.max(3, plotH * 0.82 * decay * (0.35 + params.mix * 0.65));
    const opacity = Math.max(0.14, Math.min(0.95, (0.25 + params.mix * 0.75) * decay));
    taps.push({
      x: padX + (beatPos / totalBeats) * plotW,
      h: barHeight,
      opacity,
      isDry: false,
    });
  }

  return (
    <div className={DISPLAY_FRAME_CLASS}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[92px] w-full"
        aria-label="Prism Delay rhythmic echo tap timeline"
      >
        {/* Beat Grid */}
        {[1, 2, 3, 4].map((beat) => {
          const x = padX + (beat / totalBeats) * plotW;
          return (
            <line
              key={beat}
              x1={x}
              y1={padY}
              x2={x}
              y2={padY + plotH}
              stroke="#ffffff"
              strokeOpacity="0.08"
              strokeDasharray="2 3"
            />
          );
        })}

        {/* Baseline */}
        <line
          x1={padX}
          y1={padY + plotH}
          x2={width - padX}
          y2={padY + plotH}
          stroke="#ffffff"
          strokeOpacity="0.14"
        />

        {/* Tap Bars */}
        {taps.map((tap, idx) => (
          <rect
            key={idx}
            x={tap.x - 2.5}
            y={padY + plotH - tap.h}
            width={tap.isDry ? 4 : 5}
            height={tap.h}
            rx={1.5}
            fill={tap.isDry ? "#e2e8f0" : tapColor}
            fillOpacity={tap.opacity}
          />
        ))}

        {/* Division Badge */}
        <text
          x={width - padX}
          y={11}
          textAnchor="end"
          fill={tapColor}
          fontSize="8"
          fontFamily="monospace"
          fontWeight="600"
        >
          {params.division} SYNC
        </text>
      </svg>
    </div>
  );
}

export function ReverbHardwareDisplay({ params }: { params: ReverbPluginParams }) {
  const gradId = useId();
  const width = 260;
  const height = 92;
  const padX = 10;
  const padY = 10;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const lowCutNorm = Math.max(0, Math.min(1, (params.lowCutHz - 60) / (1200 - 60)));
  const lowCutWidth = 14 + lowCutNorm * (plotW * 0.42);
  const mixScale = 0.25 + params.mix * 0.75;

  const { tailPath, tailArea } = useMemo(() => {
    const samples = 56;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= samples; i += 1) {
      const t = i / samples;
      const env = Math.pow(1 - t, 2.3) * mixScale;
      const ripple = 1 + Math.sin(t * 28) * 0.045 * (1 - t);
      const x = padX + t * plotW;
      const y = padY + plotH - Math.max(0, env * ripple) * (plotH * 0.92);
      pts.push([x, y]);
    }
    const line = pts
      .map(([x, y], idx) => `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(" ");
    const area = `${line} L${(padX + plotW).toFixed(1)},${(padY + plotH).toFixed(1)} L${padX.toFixed(1)},${(padY + plotH).toFixed(1)} Z`;
    return { tailPath: line, tailArea: area };
  }, [mixScale, padX, padY, plotH, plotW]);

  return (
    <div className={DISPLAY_FRAME_CLASS}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[92px] w-full"
        aria-label="Prism Reverb decay tail and low-cut display"
      >
        <defs>
          <linearGradient id={`${gradId}-tail`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#a78bfa" stopOpacity={0.45 * mixScale} />
            <stop offset="60%" stopColor="#22d3ee" stopOpacity={0.22 * mixScale} />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Grid */}
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={padX + f * plotW}
            y1={padY}
            x2={padX + f * plotW}
            y2={padY + plotH}
            stroke="#ffffff"
            strokeOpacity="0.06"
            strokeDasharray="2 3"
          />
        ))}

        {/* Decay Tail */}
        <path d={tailArea} fill={`url(#${gradId}-tail)`} />
        <path
          d={tailPath}
          fill="none"
          stroke="#a78bfa"
          strokeOpacity={0.4 + params.mix * 0.6}
          strokeWidth="2"
          strokeLinecap="round"
        />

        {/* Shaded Low-Cut Filter Zone */}
        <rect
          x={padX}
          y={padY}
          width={lowCutWidth}
          height={plotH}
          fill="#f59e0b"
          fillOpacity="0.14"
        />
        <line
          x1={padX + lowCutWidth}
          y1={padY}
          x2={padX + lowCutWidth}
          y2={padY + plotH}
          stroke="#f59e0b"
          strokeWidth="1.5"
          strokeDasharray="3 2"
        />
        <text
          x={padX + 4}
          y={padY + 9}
          fill="#f59e0b"
          fontSize="7"
          fontFamily="monospace"
          fontWeight="600"
        >
          HP {Math.round(params.lowCutHz)}Hz
        </text>
      </svg>
    </div>
  );
}

export function SoftClipperHardwareDisplay({ params }: { params: SoftClipperPluginParams }) {
  const width = 260;
  const height = 92;
  const padX = 16;
  const padY = 10;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;
  const cx = padX + plotW / 2;
  const cy = padY + plotH / 2;

  const curvePath = useMemo(() => {
    const samples = 64;
    const k = 1 + Math.max(0, Math.min(1, params.clipAmount)) * 8;
    const norm = Math.tanh(k) || 1;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= samples; i += 1) {
      const xIn = (i / samples) * 2 - 1; // -1..+1
      const driven = Math.max(-1, Math.min(1, xIn * (0.45 + params.drive * 0.22)));
      const shaped = (Math.tanh(driven * k) / norm) * Math.min(1.15, params.outputGain);
      const clampedOut = Math.max(-1.05, Math.min(1.05, shaped));
      const px = cx + xIn * (plotW / 2);
      const py = cy - (clampedOut / 1.15) * (plotH / 2);
      pts.push([px, py]);
    }
    return pts
      .map(([x, y], idx) => `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(" ");
  }, [cx, cy, params.clipAmount, params.drive, params.outputGain, plotH, plotW]);

  return (
    <div className={DISPLAY_FRAME_CLASS}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[92px] w-full"
        aria-label="Soft Clipper waveshaper transfer curve"
      >
        {/* Crosshair Axes */}
        <line x1={padX} y1={cy} x2={width - padX} y2={cy} stroke="#ffffff" strokeOpacity="0.1" />
        <line x1={cx} y1={padY} x2={cx} y2={height - padY} stroke="#ffffff" strokeOpacity="0.1" />

        {/* Ceiling Guides */}
        <line
          x1={padX}
          y1={padY + 4}
          x2={width - padX}
          y2={padY + 4}
          stroke="#f59e0b"
          strokeOpacity="0.18"
          strokeDasharray="2 3"
        />
        <line
          x1={padX}
          y1={height - padY - 4}
          x2={width - padX}
          y2={height - padY - 4}
          stroke="#f59e0b"
          strokeOpacity="0.18"
          strokeDasharray="2 3"
        />

        {/* Linear 1:1 Guide */}
        <line
          x1={padX}
          y1={height - padY}
          x2={width - padX}
          y2={padY}
          stroke="#94a3b8"
          strokeOpacity="0.25"
          strokeDasharray="3 3"
        />

        {/* Saturated S-Curve */}
        <path
          d={curvePath}
          fill="none"
          stroke="#f59e0b"
          strokeWidth="2.2"
          strokeLinecap="round"
          style={{ filter: "drop-shadow(0 0 4px rgba(245,158,11,0.55))" }}
        />

        <text
          x={width - padX}
          y={11}
          textAnchor="end"
          fill="#f59e0b"
          fontSize="7.5"
          fontFamily="monospace"
          fontWeight="600"
        >
          {params.drive.toFixed(1)}x SAT
        </text>
      </svg>
    </div>
  );
}

export function PrismBeatHardwareDisplay({ params }: { params: PrismBeatParams }) {
  const isPlaying = useJamStore((s) => s.transport.isPlaying);
  const bpm = useJamStore((s) => s.transport.bpm);
  const playheadRef = useRef<SVGLineElement | null>(null);

  const beats = prismBeatLoopLengthToBeats(params.loopLength);
  const width = 260;
  const height = 92;
  const padX = 8;
  const padY = 10;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const { linePath, areaPath } = useMemo(() => {
    const samples = 96;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= samples; i += 1) {
      const phase = i / samples;
      const val = evaluatePrismBeatCurve(params.mode, phase, params.loopLength);
      const x = padX + phase * plotW;
      const y = padY + plotH - val * plotH;
      pts.push([x, y]);
    }
    const line = pts
      .map(([x, y], idx) => `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(" ");
    const area = `${line} L${(padX + plotW).toFixed(1)},${(padY + plotH).toFixed(1)} L${padX.toFixed(1)},${(padY + plotH).toFixed(1)} Z`;
    return { linePath: line, areaPath: area };
  }, [padX, padY, params.loopLength, params.mode, plotH, plotW]);

  useEffect(() => {
    if (!isPlaying) {
      if (playheadRef.current) {
        playheadRef.current.setAttribute("opacity", "0");
      }
      return;
    }

    const loopMs = (60 / Math.max(40, Math.min(240, bpm))) * beats * 1000;
    const startMs = performance.now();
    let rafId = 0;

    const tick = (nowMs: number) => {
      const phase = ((nowMs - startMs) % loopMs) / loopMs;
      const x = (padX + phase * plotW).toFixed(1);
      if (playheadRef.current) {
        playheadRef.current.setAttribute("x1", x);
        playheadRef.current.setAttribute("x2", x);
        playheadRef.current.setAttribute("opacity", "0.95");
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [beats, bpm, isPlaying, padX, plotW]);

  return (
    <div className={DISPLAY_FRAME_CLASS}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[92px] w-full"
        aria-label={`PrismBeat ${params.mode} curve preview`}
      >
        {/* Beat Grid Lines */}
        {Array.from({ length: beats - 1 }, (_, idx) => {
          const x = padX + ((idx + 1) / beats) * plotW;
          return (
            <line
              key={idx}
              x1={x}
              y1={padY}
              x2={x}
              y2={padY + plotH}
              stroke="#ffffff"
              strokeOpacity="0.1"
              strokeDasharray="2 3"
            />
          );
        })}

        <path d={areaPath} fill="#22d3ee" fillOpacity="0.16" />
        <path
          d={linePath}
          fill="none"
          stroke="#22d3ee"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        <line
          ref={playheadRef}
          x1={padX}
          y1={padY}
          x2={padX}
          y2={padY + plotH}
          stroke="#a78bfa"
          strokeWidth="1.75"
          opacity="0"
        />
      </svg>
    </div>
  );
}
