import { prismBeatLoopLengthToBeats } from "@prismdaw/shared";
import type { PrismBeatLoopLength, PrismBeatMode } from "@prismdaw/shared";

export const PRISM_BEAT_WORKLET_URL = "/worklets/prism-beat-processor.js";
export const PRISM_BEAT_PROCESSOR_NAME = "prism-beat-processor";

export const PRISM_BEAT_MODE_INDEX: Readonly<Record<PrismBeatMode, number>> = {
  halftime: 0,
  reverse: 1,
  stutter: 2,
  pump: 3,
  gate: 4,
  tapestop: 5,
};

export interface PrismBeatModeMeta {
  mode: PrismBeatMode;
  label: string;
  kind: "time" | "volume";
}

export const PRISM_BEAT_MODES: readonly PrismBeatModeMeta[] = [
  { mode: "halftime", label: "Half-Time", kind: "time" },
  { mode: "reverse", label: "Reverse", kind: "time" },
  { mode: "tapestop", label: "Tape Stop", kind: "time" },
  { mode: "pump", label: "Pump", kind: "volume" },
  { mode: "gate", label: "Gate", kind: "volume" },
  { mode: "stutter", label: "Stutter", kind: "volume" },
] as const;

export const PRISM_BEAT_LOOP_OPTIONS: readonly PrismBeatLoopLength[] = ["1/2", "1", "2"] as const;

/**
 * Evaluates a normalized curve value (0..1) at normalized loop phase (0..1)
 * for both the MixerPanel mini visual curve preview and the fallback volume-gate envelope.
 */
export function evaluatePrismBeatCurve(
  mode: PrismBeatMode,
  phase01: number,
  loopLength: PrismBeatLoopLength,
): number {
  const p = ((phase01 % 1) + 1) % 1;
  const beats = prismBeatLoopLengthToBeats(loopLength);

  switch (mode) {
    case "halftime":
      // Visualizes time-offset lag ramping from 1.0 down to 0.5 across the loop
      return 1 - 0.5 * p;

    case "reverse": {
      const segPhase = (p * beats) % 1;
      return 1 - segPhase;
    }

    case "tapestop": {
      const stopStart = (beats - 1) / beats;
      if (p < stopStart) return 1.0;
      const t = (p - stopStart) / (1 - stopStart);
      return Math.max(0.05, 1 - t * t);
    }

    case "pump": {
      const beatPhase = (p * beats) % 1;
      if (beatPhase < 0.04) {
        return 1.0 - (beatPhase / 0.04) * 0.94;
      }
      const rise = (beatPhase - 0.04) / 0.96;
      return 0.06 + 0.94 * Math.pow(rise, 0.65);
    }

    case "gate": {
      const eighthPhase = (p * beats * 2) % 1;
      return eighthPhase < 0.55 ? 1.0 : 0.05;
    }

    case "stutter": {
      if (p < 0.5) return 1.0;
      const sixteenthPhase = (p * beats * 4) % 1;
      return sixteenthPhase < 0.52 ? 1.0 : 0.05;
    }
  }
}

export function isVolumeGateMode(mode: PrismBeatMode): boolean {
  return mode === "pump" || mode === "gate" || mode === "stutter";
}
