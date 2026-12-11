"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

export type RotaryKnobAccent = "cyan" | "violet" | "amber" | "theme";

export interface RotaryKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  bipolar?: boolean;
  accent?: RotaryKnobAccent;
  size?: number;
  formatValue?: (value: number) => string;
  onChange: (nextValue: number) => void;
  ariaLabel?: string;
}

const ACCENT_STROKE: Record<RotaryKnobAccent, string> = {
  cyan: "#22d3ee",
  violet: "#a78bfa",
  amber: "#f59e0b",
  theme: "var(--accent-primary)",
};

const START_ANGLE_DEG = -135;
const SWEEP_DEG = 270;

export function clampKnobValue(value: number, min: number, max: number, step?: number): number {
  const safeVal = Number.isFinite(value) ? value : min;
  const clamped = Math.max(min, Math.min(max, safeVal));
  if (!step || step <= 0) return clamped;
  const steps = Math.round((clamped - min) / step);
  const quantized = min + steps * step;
  // Eliminate IEEE-754 trailing decimals based on step precision
  const decimals = Math.max(0, (step.toString().split(".")[1] ?? "").length + 1);
  return Math.max(min, Math.min(max, Number(quantized.toFixed(decimals))));
}

export function computeKnobNextKeyValue(params: {
  key: string;
  shiftKey?: boolean;
  value: number;
  min: number;
  max: number;
  step?: number;
}): number | null {
  const range = Math.max(1e-6, params.max - params.min);
  const effectiveStep = params.step && params.step > 0 ? params.step : range / 50;
  const mult = params.shiftKey ? 0.25 : 1;

  switch (params.key) {
    case "ArrowUp":
    case "ArrowRight":
      return clampKnobValue(params.value + effectiveStep * mult, params.min, params.max, params.step);
    case "ArrowDown":
    case "ArrowLeft":
      return clampKnobValue(params.value - effectiveStep * mult, params.min, params.max, params.step);
    case "PageUp":
      return clampKnobValue(params.value + effectiveStep * 5, params.min, params.max, params.step);
    case "PageDown":
      return clampKnobValue(params.value - effectiveStep * 5, params.min, params.max, params.step);
    case "Home":
      return clampKnobValue(params.min, params.min, params.max, params.step);
    case "End":
      return clampKnobValue(params.max, params.min, params.max, params.step);
    default:
      return null;
  }
}

export function computeKnobResetValue(params: {
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  bipolar?: boolean;
}): number {
  const raw =
    params.defaultValue !== undefined
      ? params.defaultValue
      : params.bipolar
        ? (params.min + params.max) / 2
        : params.min;
  return clampKnobValue(raw, params.min, params.max, params.step);
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): [number, number] {
  const rad = (angleDeg * Math.PI) / 180;
  return [cx + r * Math.sin(rad), cy - r * Math.cos(rad)];
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
): string {
  const delta = endDeg - startDeg;
  if (Math.abs(delta) < 0.25) return "";
  const [x1, y1] = polarToCartesian(cx, cy, r, startDeg);
  const [x2, y2] = polarToCartesian(cx, cy, r, endDeg);
  const largeArc = Math.abs(delta) > 180 ? 1 : 0;
  const sweepFlag = delta >= 0 ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${largeArc} ${sweepFlag} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

export function RotaryKnob({
  label,
  value,
  min,
  max,
  step,
  defaultValue,
  bipolar = false,
  accent = "theme",
  size = 40,
  formatValue,
  onChange,
  ariaLabel,
}: RotaryKnobProps) {
  const [isDragging, setIsDragging] = useState(false);
  const dragStateRef = useRef<{ startY: number; startValue: number } | null>(null);

  const safeValue = clampKnobValue(value, min, max);
  const range = Math.max(1e-6, max - min);
  const norm = (safeValue - min) / range;
  const angleDeg = START_ANGLE_DEG + norm * SWEEP_DEG;

  const resetTarget = computeKnobResetValue({ min, max, step, defaultValue, bipolar });
  const centerNorm = bipolar ? (resetTarget - min) / range : 0;
  const centerAngleDeg = START_ANGLE_DEG + centerNorm * SWEEP_DEG;

  const cx = 24;
  const cy = 24;
  const trackRadius = 18;
  const capRadius = 12.5;
  const trackPath = describeArc(cx, cy, trackRadius, START_ANGLE_DEG, START_ANGLE_DEG + SWEEP_DEG);
  const activePath = bipolar
    ? describeArc(
        cx,
        cy,
        trackRadius,
        Math.min(centerAngleDeg, angleDeg),
        Math.max(centerAngleDeg, angleDeg),
      )
    : describeArc(cx, cy, trackRadius, START_ANGLE_DEG, angleDeg);

  const [tickInnerX, tickInnerY] = polarToCartesian(cx, cy, 4.5, angleDeg);
  const [tickOuterX, tickOuterY] = polarToCartesian(cx, cy, capRadius - 1.5, angleDeg);

  const strokeColor = ACCENT_STROKE[accent];
  const displayValue = formatValue ? formatValue(safeValue) : safeValue.toFixed(2);

  const commitValue = (rawNext: number) => {
    const next = clampKnobValue(rawNext, min, max, step);
    if (next !== safeValue) {
      onChange(next);
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    event.preventDefault();
    event.currentTarget.focus();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in tests may not support setPointerCapture
    }
    dragStateRef.current = { startY: event.clientY, startValue: safeValue };
    setIsDragging(true);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    const deltaY = drag.startY - event.clientY;
    const pixelsPerFullRange = event.shiftKey ? 520 : 140;
    const deltaValue = (deltaY / pixelsPerFullRange) * range;
    commitValue(drag.startValue + deltaValue);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current) return;
    dragStateRef.current = null;
    setIsDragging(false);
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore
    }
  };

  const handleDoubleClick = () => {
    commitValue(resetTarget);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = computeKnobNextKeyValue({
      key: event.key,
      shiftKey: event.shiftKey,
      value: safeValue,
      min,
      max,
      step,
    });
    if (next === null) return;
    event.preventDefault();
    commitValue(next);
  };

  return (
    <div className="flex flex-col items-center gap-0.5 select-none">
      <span className="max-w-full truncate text-[9px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
        {label}
      </span>
      <div
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel ?? label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={safeValue}
        aria-valuetext={displayValue}
        data-bipolar={bipolar ? "true" : "false"}
        title={`${label}: ${displayValue} (drag vertically, Shift for fine, double-click to reset)`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onDoubleClick={handleDoubleClick}
        onKeyDown={handleKeyDown}
        style={{ width: size, height: size, touchAction: "none" }}
        className={`group relative flex cursor-ns-resize items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
          isDragging ? "scale-[1.04]" : "hover:scale-[1.02]"
        } transition-transform`}
      >
        <svg viewBox="0 0 48 48" className="h-full w-full overflow-visible" aria-hidden="true">
          {/* Recessed Track */}
          <path
            d={trackPath}
            fill="none"
            stroke="var(--border-strong)"
            strokeOpacity="0.45"
            strokeWidth="3.2"
            strokeLinecap="round"
          />

          {/* Active Value Arc */}
          {activePath ? (
            <path
              d={activePath}
              data-testid="knob-active-arc"
              fill="none"
              stroke={strokeColor}
              strokeWidth="3.2"
              strokeLinecap="round"
              style={{
                filter: isDragging ? `drop-shadow(0 0 4px ${strokeColor})` : undefined,
              }}
            />
          ) : null}

          {/* Dial Body */}
          <circle
            cx={cx}
            cy={cy}
            r={capRadius}
            fill="var(--bg-surface-elevated)"
            stroke="var(--border-strong)"
            strokeWidth="1.25"
          />
          <circle
            cx={cx}
            cy={cy}
            r={capRadius - 2.5}
            fill="var(--bg-control)"
            fillOpacity="0.85"
          />

          {/* Crisp Indicator Tick */}
          <line
            x1={tickInnerX}
            y1={tickInnerY}
            x2={tickOuterX}
            y2={tickOuterY}
            stroke={strokeColor}
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <span className="font-mono text-[9.5px] leading-tight text-[var(--text-secondary)] tabular-nums">
        {displayValue}
      </span>
    </div>
  );
}
