"use client";

import { useEffect, useRef } from "react";

export type SpectrumBand = "low" | "mid" | "high";

export interface SpectrumPulseState {
  low: number;
  mid: number;
  high: number;
}

export interface PrismaticStageCanvasProps {
  pulseRef: React.RefObject<SpectrumPulseState>;
  analyserRef?: React.RefObject<AnalyserNode | null>;
}

interface PaletteColors {
  isLight: boolean;
  beamCore: string;
  beamGlow: string;
  prismStroke: string;
  prismFill: string;
  cyan: [number, number, number];
  violet: [number, number, number];
  amber: [number, number, number];
  tickColor: string;
}

function readThemePalette(): PaletteColors {
  if (typeof document === "undefined") {
    return {
      isLight: false,
      beamCore: "rgba(226, 244, 255, 0.72)",
      beamGlow: "rgba(56, 189, 248, 0.25)",
      prismStroke: "rgba(186, 230, 253, 0.34)",
      prismFill: "rgba(148, 163, 184, 0.06)",
      cyan: [34, 211, 238],
      violet: [139, 92, 246],
      amber: [245, 158, 11],
      tickColor: "rgba(148, 163, 184, 0.14)",
    };
  }

  const theme = document.documentElement.dataset.theme ?? "obsidian";
  if (theme === "daylight") {
    return {
      isLight: true,
      beamCore: "rgba(15, 23, 42, 0.32)",
      beamGlow: "rgba(13, 148, 136, 0.18)",
      prismStroke: "rgba(15, 23, 42, 0.24)",
      prismFill: "rgba(255, 255, 255, 0.55)",
      cyan: [13, 148, 136],
      violet: [79, 70, 229],
      amber: [217, 119, 6],
      tickColor: "rgba(15, 23, 42, 0.12)",
    };
  }

  if (theme === "analog") {
    return {
      isLight: false,
      beamCore: "rgba(255, 243, 224, 0.72)",
      beamGlow: "rgba(245, 158, 11, 0.26)",
      prismStroke: "rgba(245, 198, 140, 0.32)",
      prismFill: "rgba(245, 198, 140, 0.05)",
      cyan: [45, 212, 191],
      violet: [192, 132, 252],
      amber: [245, 158, 11],
      tickColor: "rgba(245, 198, 140, 0.12)",
    };
  }

  if (theme === "midnight") {
    return {
      isLight: false,
      beamCore: "rgba(245, 243, 255, 0.78)",
      beamGlow: "rgba(232, 121, 249, 0.3)",
      prismStroke: "rgba(192, 132, 252, 0.38)",
      prismFill: "rgba(139, 92, 246, 0.08)",
      cyan: [34, 211, 238],
      violet: [232, 121, 249],
      amber: [251, 191, 36],
      tickColor: "rgba(192, 132, 252, 0.16)",
    };
  }

  return {
    isLight: false,
    beamCore: "rgba(226, 244, 255, 0.74)",
    beamGlow: "rgba(34, 211, 238, 0.25)",
    prismStroke: "rgba(186, 230, 253, 0.32)",
    prismFill: "rgba(148, 163, 184, 0.06)",
    cyan: [34, 211, 238],
    violet: [139, 92, 246],
    amber: [245, 158, 11],
    tickColor: "rgba(148, 163, 184, 0.14)",
  };
}

function rgba(rgb: [number, number, number], alpha: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
}

export function PrismaticStageCanvas({
  pulseRef,
  analyserRef,
}: PrismaticStageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let palette = readThemePalette();
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const pointerTarget = { x: 0, y: 0 };
    const pointerSmooth = { x: 0, y: 0 };
    const liveBands: SpectrumPulseState = { low: 0, mid: 0, high: 0 };
    let freqBins: Uint8Array<ArrayBuffer> | null = null;

    const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let prefersReducedMotion = reducedMotionQuery.matches;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };
    resize();

    const drawFrame = (timeSec: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const pulse = pulseRef.current ?? { low: 0, mid: 0, high: 0 };
      const lowEnergy = Math.min(1.2, Math.max(pulse.low, liveBands.low));
      const midEnergy = Math.min(1.2, Math.max(pulse.mid, liveBands.mid));
      const highEnergy = Math.min(1.2, Math.max(pulse.high, liveBands.high));
      const totalEnergy = Math.min(1.5, lowEnergy + midEnergy + highEnergy);

      // Position prism convergence higher/offset so refracted beams frame the hero cleanly
      const isNarrow = width < 768;
      const prismX = isNarrow ? width * 0.5 : width * 0.34;
      const prismY = isNarrow ? height * 0.24 : height * 0.31;
      const prismRadius = Math.max(54, Math.min(104, Math.min(width, height) * 0.125));

      // Subtle pointer-driven refraction tilt
      const tiltY = pointerSmooth.y * 0.14;
      const spreadShift = pointerSmooth.x * 0.08;

      // 1. Atmospheric ambient halo behind prism
      const auraRadius = Math.max(width, height) * 0.52;
      const auraGrad = ctx.createRadialGradient(
        prismX + prismRadius * 0.6,
        prismY,
        prismRadius * 0.15,
        prismX + prismRadius * 0.6,
        prismY,
        auraRadius,
      );
      const auraBaseAlpha = palette.isLight ? 0.11 : 0.16;
      auraGrad.addColorStop(0, rgba(palette.cyan, auraBaseAlpha + pulse.low * 0.14));
      auraGrad.addColorStop(0.38, rgba(palette.violet, auraBaseAlpha * 0.72 + pulse.mid * 0.14));
      auraGrad.addColorStop(0.72, rgba(palette.amber, auraBaseAlpha * 0.38 + pulse.high * 0.12));
      auraGrad.addColorStop(1, "rgba(0, 0, 0, 0)");

      ctx.fillStyle = auraGrad;
      ctx.fillRect(0, 0, width, height);

      // 2. Incoming coherent light beam from the left into the prism's left face
      const entryX = prismX - prismRadius * 0.46;
      const entryY = prismY + prismRadius * 0.06;
      const sourceY = entryY + height * (0.08 + tiltY * 0.45);

      ctx.save();
      ctx.globalCompositeOperation = palette.isLight ? "source-over" : "lighter";

      const inGrad = ctx.createLinearGradient(0, sourceY, entryX, entryY);
      inGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
      inGrad.addColorStop(0.55, palette.beamGlow);
      inGrad.addColorStop(1, palette.beamCore);

      // Outer glow
      ctx.strokeStyle = inGrad;
      ctx.lineWidth = 10 + totalEnergy * 6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(0, sourceY);
      ctx.lineTo(entryX, entryY);
      ctx.stroke();

      // Core beam
      ctx.strokeStyle = palette.beamCore;
      ctx.lineWidth = 1.6 + totalEnergy * 0.9;
      ctx.beginPath();
      ctx.moveTo(0, sourceY);
      ctx.lineTo(entryX, entryY);
      ctx.stroke();

      // 3. Refracted spectrum bands fanning out to the right (Cyan=low, Violet=mid, Amber=high)
      const exitX = prismX + prismRadius * 0.46;
      const exitY = prismY + prismRadius * 0.02;

      const bands: Array<{
        rgb: [number, number, number];
        angleRad: number;
        energy: number;
        freq: number;
        speed: number;
        phase: number;
      }> = [
        {
          rgb: palette.cyan,
          angleRad: -0.2 + tiltY * 0.45 - spreadShift,
          energy: lowEnergy,
          freq: 0.011,
          speed: 2.1,
          phase: 0,
        },
        {
          rgb: palette.violet,
          angleRad: 0.01 + tiltY * 0.65,
          energy: midEnergy,
          freq: 0.018,
          speed: 3.0,
          phase: 1.7,
        },
        {
          rgb: palette.amber,
          angleRad: 0.22 + tiltY * 0.85 + spreadShift,
          energy: highEnergy,
          freq: 0.028,
          speed: 4.4,
          phase: 3.1,
        },
      ];

      const rayLength = Math.max(width - exitX + 80, width * 0.65);

      for (const band of bands) {
        const endX = exitX + Math.cos(band.angleRad) * rayLength;
        const endY = exitY + Math.sin(band.angleRad) * rayLength;

        // Soft spectral dispersion cone
        const coneSpread = 0.055 + band.energy * 0.035;
        const coneGrad = ctx.createLinearGradient(exitX, exitY, endX, endY);
        const baseConeAlpha = palette.isLight ? 0.14 : 0.17;
        coneGrad.addColorStop(0, rgba(band.rgb, baseConeAlpha + band.energy * 0.26));
        coneGrad.addColorStop(0.55, rgba(band.rgb, (baseConeAlpha + band.energy * 0.2) * 0.45));
        coneGrad.addColorStop(1, rgba(band.rgb, 0));

        ctx.fillStyle = coneGrad;
        ctx.beginPath();
        ctx.moveTo(exitX, exitY);
        ctx.lineTo(
          exitX + Math.cos(band.angleRad - coneSpread) * rayLength,
          exitY + Math.sin(band.angleRad - coneSpread) * rayLength,
        );
        ctx.lineTo(
          exitX + Math.cos(band.angleRad + coneSpread) * rayLength,
          exitY + Math.sin(band.angleRad + coneSpread) * rayLength,
        );
        ctx.closePath();
        ctx.fill();

        // Harmonic frequency wave along the refracted ray
        const segments = 56;
        const perpX = -Math.sin(band.angleRad);
        const perpY = Math.cos(band.angleRad);
        const waveAmp = (prefersReducedMotion ? 2.5 : 4.5) + band.energy * 22;

        const waveGrad = ctx.createLinearGradient(exitX, exitY, endX, endY);
        const coreAlpha = palette.isLight ? 0.58 : 0.72;
        waveGrad.addColorStop(0, rgba(band.rgb, Math.min(1, coreAlpha + band.energy * 0.28)));
        waveGrad.addColorStop(0.65, rgba(band.rgb, (coreAlpha + band.energy * 0.22) * 0.55));
        waveGrad.addColorStop(1, rgba(band.rgb, 0));

        ctx.strokeStyle = waveGrad;
        ctx.lineWidth = 1.5 + band.energy * 2.4;
        ctx.beginPath();
        for (let i = 0; i <= segments; i += 1) {
          const t = i / segments;
          const dist = t * rayLength;
          const envelope = Math.sin(Math.min(1, t * 2.4) * Math.PI * 0.5) * (1 - t * 0.75);
          const waveOffset =
            Math.sin(dist * band.freq - timeSec * band.speed + band.phase) *
            waveAmp *
            envelope;
          const px = exitX + Math.cos(band.angleRad) * dist + perpX * waveOffset;
          const py = exitY + Math.sin(band.angleRad) * dist + perpY * waveOffset;
          if (i === 0) {
            ctx.moveTo(px, py);
          } else {
            ctx.lineTo(px, py);
          }
        }
        ctx.stroke();
      }
      ctx.restore();

      // 4. Geometric equilateral prism centerpiece with subtle apex facet highlight
      const topX = prismX;
      const topY = prismY - prismRadius * 0.92;
      const rightX = prismX + prismRadius * 0.86;
      const rightY = prismY + prismRadius * 0.62;
      const leftX = prismX - prismRadius * 0.86;
      const leftY = prismY + prismRadius * 0.62;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(topX, topY);
      ctx.lineTo(rightX, rightY);
      ctx.lineTo(leftX, leftY);
      ctx.closePath();

      // Subtle faceted glass fill echoing the Prism logo
      const facetFill = ctx.createLinearGradient(topX, topY, rightX, rightY);
      facetFill.addColorStop(0, rgba(palette.cyan, palette.isLight ? 0.12 : 0.11));
      facetFill.addColorStop(0.55, palette.prismFill);
      facetFill.addColorStop(1, rgba(palette.violet, palette.isLight ? 0.08 : 0.07));
      ctx.fillStyle = facetFill;
      ctx.fill();

      // Faint outer triangular prism outline
      ctx.strokeStyle = palette.prismStroke;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Luminous apex ridge highlight (top vertex down both upper faces)
      const apexGrad = ctx.createLinearGradient(topX, topY, prismX, prismY + prismRadius * 0.35);
      apexGrad.addColorStop(0, palette.beamCore);
      apexGrad.addColorStop(0.65, rgba(palette.cyan, palette.isLight ? 0.28 : 0.32));
      apexGrad.addColorStop(1, "rgba(255, 255, 255, 0)");

      ctx.strokeStyle = apexGrad;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(leftX + (topX - leftX) * 0.35, leftY + (topY - leftY) * 0.35);
      ctx.lineTo(topX, topY);
      ctx.lineTo(rightX + (topX - rightX) * 0.35, rightY + (topY - rightY) * 0.35);
      ctx.stroke();

      // Subtle inner facet bisector from apex toward the dispersion split
      ctx.strokeStyle = rgba(palette.cyan, (palette.isLight ? 0.14 : 0.16) + totalEnergy * 0.12);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(topX, topY);
      ctx.lineTo(exitX, exitY);
      ctx.stroke();

      // Internal refraction chord inside the prism
      const chordGrad = ctx.createLinearGradient(entryX, entryY, exitX, exitY);
      chordGrad.addColorStop(0, palette.beamCore);
      chordGrad.addColorStop(0.5, rgba(palette.cyan, 0.55 + totalEnergy * 0.25));
      chordGrad.addColorStop(1, rgba(palette.violet, 0.55 + totalEnergy * 0.25));

      ctx.strokeStyle = chordGrad;
      ctx.lineWidth = 2 + totalEnergy * 1.4;
      ctx.beginPath();
      ctx.moveTo(entryX, entryY);
      ctx.lineTo(exitX, exitY);
      ctx.stroke();

      // Soft dispersion split glint at exit facet
      const splitRadius = 10 + totalEnergy * 10;
      const splitGlow = ctx.createRadialGradient(exitX, exitY, 0, exitX, exitY, splitRadius);
      splitGlow.addColorStop(0, palette.beamCore);
      splitGlow.addColorStop(0.5, rgba(palette.cyan, (palette.isLight ? 0.28 : 0.38) + totalEnergy * 0.2));
      splitGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = splitGlow;
      ctx.beginPath();
      ctx.arc(exitX, exitY, splitRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 5. Minimalist frequency scale hairlines along bottom margin
      const tickCount = Math.min(48, Math.max(20, Math.floor(width / 32)));
      const tickSpacing = width / tickCount;
      const baseY = height - 64;
      ctx.strokeStyle = palette.tickColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < tickCount; i += 1) {
        const x = i * tickSpacing;
        const isMajor = i % 4 === 0;
        const tickH = isMajor ? 10 : 5;
        ctx.moveTo(x, baseY);
        ctx.lineTo(x, baseY - tickH);
      }
      ctx.stroke();
    };

    let frameId = 0;
    let lastMs = performance.now();
    const startMs = lastMs;

    const tick = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) / 1000));
      lastMs = nowMs;

      // Smoothly lerp pointer & exponentially decay band pulses
      const lerpFactor = 1 - Math.exp(-dt * 5.5);
      pointerSmooth.x += (pointerTarget.x - pointerSmooth.x) * lerpFactor;
      pointerSmooth.y += (pointerTarget.y - pointerSmooth.y) * lerpFactor;

      const decay = Math.exp(-dt * 3.8);
      if (pulseRef.current) {
        pulseRef.current.low = pulseRef.current.low > 0.002 ? pulseRef.current.low * decay : 0;
        pulseRef.current.mid = pulseRef.current.mid > 0.002 ? pulseRef.current.mid * decay : 0;
        pulseRef.current.high = pulseRef.current.high > 0.002 ? pulseRef.current.high * decay : 0;
      }

      // Sample live SynthEngine AnalyserNode when audio is playing, easing smoothly to 0 when idle
      const analyser = analyserRef?.current ?? null;
      const smoothFall = Math.exp(-dt * 6.0);
      if (analyser && analyser.frequencyBinCount > 0) {
        if (!freqBins || freqBins.length !== analyser.frequencyBinCount) {
          freqBins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        }
        analyser.getByteFrequencyData(freqBins);

        const binCount = freqBins.length;
        const lowEnd = Math.min(binCount, 12);
        const midEnd = Math.min(binCount, 68);
        const highEnd = Math.min(binCount, 220);

        let lowSum = 0;
        for (let i = 1; i < lowEnd; i++) lowSum += freqBins[i] ?? 0;
        let midSum = 0;
        for (let i = lowEnd; i < midEnd; i++) midSum += freqBins[i] ?? 0;
        let highSum = 0;
        for (let i = midEnd; i < highEnd; i++) highSum += freqBins[i] ?? 0;

        const targetLow = lowEnd > 1 ? Math.min(1, (lowSum / ((lowEnd - 1) * 255)) * 1.35) : 0;
        const targetMid = midEnd > lowEnd ? Math.min(1, (midSum / ((midEnd - lowEnd) * 255)) * 1.45) : 0;
        const targetHigh = highEnd > midEnd ? Math.min(1, (highSum / ((highEnd - midEnd) * 255)) * 1.6) : 0;

        liveBands.low =
          targetLow > liveBands.low ? liveBands.low + (targetLow - liveBands.low) * 0.45 : liveBands.low * smoothFall;
        liveBands.mid =
          targetMid > liveBands.mid ? liveBands.mid + (targetMid - liveBands.mid) * 0.45 : liveBands.mid * smoothFall;
        liveBands.high =
          targetHigh > liveBands.high ? liveBands.high + (targetHigh - liveBands.high) * 0.45 : liveBands.high * smoothFall;
      } else {
        liveBands.low = liveBands.low > 0.002 ? liveBands.low * smoothFall : 0;
        liveBands.mid = liveBands.mid > 0.002 ? liveBands.mid * smoothFall : 0;
        liveBands.high = liveBands.high > 0.002 ? liveBands.high * smoothFall : 0;
      }

      drawFrame((nowMs - startMs) / 1000);

      if (!prefersReducedMotion) {
        frameId = window.requestAnimationFrame(tick);
      } else {
        frameId = 0;
      }
    };

    const scheduleSingleDraw = () => {
      if (prefersReducedMotion && frameId === 0) {
        frameId = window.requestAnimationFrame((nowMs) => {
          frameId = 0;
          drawFrame((nowMs - startMs) / 1000);
        });
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (prefersReducedMotion) return;
      pointerTarget.x = (e.clientX / Math.max(1, width) - 0.5) * 2;
      pointerTarget.y = (e.clientY / Math.max(1, height) - 0.5) * 2;
    };

    const handleResize = () => {
      resize();
      scheduleSingleDraw();
    };

    const handleReducedMotionChange = (e: MediaQueryListEvent) => {
      prefersReducedMotion = e.matches;
      if (!prefersReducedMotion && frameId === 0) {
        lastMs = performance.now();
        frameId = window.requestAnimationFrame(tick);
      } else {
        scheduleSingleDraw();
      }
    };

    // React immediately when the user switches themes via ThemeSelect
    const themeObserver = new MutationObserver(() => {
      palette = readThemePalette();
      scheduleSingleDraw();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("resize", handleResize);
    reducedMotionQuery.addEventListener("change", handleReducedMotionChange);

    if (prefersReducedMotion) {
      drawFrame(0);
    } else {
      frameId = window.requestAnimationFrame(tick);
    }

    return () => {
      if (frameId !== 0) {
        window.cancelAnimationFrame(frameId);
      }
      themeObserver.disconnect();
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("resize", handleResize);
      reducedMotionQuery.removeEventListener("change", handleReducedMotionChange);
    };
  }, [pulseRef, analyserRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
    />
  );
}
