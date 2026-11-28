"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { ShaderUniforms } from "@prismdaw/shared";
import type { AudioAnalyser } from "@/audio/analyser";

export interface ShaderCanvasProps {
  uniforms: ShaderUniforms;
  analyserRef?: RefObject<AudioAnalyser | null>;
  className?: string;
}

export function ShaderCanvas({ uniforms, analyserRef, className }: ShaderCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const uniformsRef = useRef<ShaderUniforms>(uniforms);

  useEffect(() => {
    uniformsRef.current = uniforms;
  }, [uniforms]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let frameId = 0;

    const renderFrame = () => {
      // TODO(visuals): bind WebGL2/Three.js shader pipeline to AudioAnalyser ref without React re-renders
      void analyserRef?.current?.getBands();
      void uniformsRef.current;
      frameId = window.requestAnimationFrame(renderFrame);
    };

    frameId = window.requestAnimationFrame(renderFrame);
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [analyserRef]);

  return (
    <canvas
      ref={canvasRef}
      className={
        className ??
        "h-full w-full rounded-lg border border-zinc-800 bg-gradient-to-br from-zinc-950 via-violet-950/30 to-cyan-950/30"
      }
      aria-label="Audio-reactive WebGL shader canvas"
    />
  );
}
