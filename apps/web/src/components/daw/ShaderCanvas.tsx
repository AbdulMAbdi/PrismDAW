"use client";

import { useEffect, useRef, useState } from "react";
import type { ShaderPresetId, ShaderUniforms } from "@prismdaw/shared";
import { readAudioFrequencyBands } from "@/audio/engineSingleton";
import { useJamStore } from "@/store/useJamStore";

const SHADER_PRESETS: readonly { id: ShaderPresetId; label: string }[] = [
  { id: "prism-wave", label: "Prism Refraction" },
  { id: "neon-tunnel", label: "Prism Tunnel" },
  { id: "plasma-grid", label: "Crystal Lattice" },
  { id: "void-pulse", label: "Prism Pulse" },
];

type Vec3Tuple = readonly [number, number, number];

interface ThemeBackdropColors {
  center: Vec3Tuple;
  edge: Vec3Tuple;
  glow: Vec3Tuple;
}

const THEME_BACKDROPS: Record<string, ThemeBackdropColors> = {
  obsidian: {
    center: [0.043, 0.067, 0.102], // #0B111A
    edge: [0.020, 0.027, 0.043],   // #05070B
    glow: [0.133, 0.827, 0.933],   // #22D3EE
  },
  midnight: {
    center: [0.071, 0.043, 0.141], // #120B24
    edge: [0.027, 0.020, 0.071],   // #070512
    glow: [0.655, 0.545, 0.980],   // #A78BFA
  },
  analog: {
    center: [0.102, 0.071, 0.039], // #1A120A
    edge: [0.035, 0.027, 0.020],   // #090705
    glow: [0.961, 0.620, 0.043],   // #F59E0B
  },
  daylight: {
    center: [0.094, 0.125, 0.149], // #182026
    edge: [0.055, 0.075, 0.094],   // #0E1318
    glow: [0.506, 0.549, 0.973],   // #818CF8
  },
};

function readActiveThemeBackdrop(): ThemeBackdropColors {
  if (typeof document === "undefined") return THEME_BACKDROPS.obsidian!;
  const theme = document.documentElement.dataset.theme ?? "obsidian";
  return THEME_BACKDROPS[theme] ?? THEME_BACKDROPS.obsidian!;
}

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
  uBgCenter: WebGLUniformLocation | null;
  uBgEdge: WebGLUniformLocation | null;
  uBgGlow: WebGLUniformLocation | null;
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
  uniform vec3 u_bgCenter;
  uniform vec3 u_bgEdge;
  uniform vec3 u_bgGlow;

  mat2 rot2(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat2(c, -s, s, c);
  }

  vec3 hueShift(vec3 col, float shift) {
    float angle = shift * 6.2831853;
    vec3 k = vec3(0.57735);
    float cosA = cos(angle);
    return col * cosA + cross(k, col) * sin(angle) + k * dot(k, col) * (1.0 - cosA);
  }

  // Exact equilateral triangle SDF centered at origin, circumradius r
  float sdEquilateralTriangle(vec2 p, float r) {
    const float k = 1.7320508;
    p.x = abs(p.x) - r;
    p.y = p.y + r / k;
    if (p.x + k * p.y > 0.0) {
      p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0;
    }
    p.x -= clamp(p.x, -2.0 * r, 0.0);
    return -length(p) * sign(p.y);
  }

  float sdSegment(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.0001), 0.0, 1.0);
    return length(pa - ba * h);
  }

  vec3 stageBackdrop(vec2 uv, float energy) {
    float dist = length(uv * vec2(0.75, 1.0));
    vec3 base = mix(u_bgCenter, u_bgEdge, smoothstep(0.05, 1.55, dist));
    float glow = exp(-dot(uv, uv) * 2.1) * (0.11 + energy * 0.14);
    return base + u_bgGlow * glow;
  }
`;

const FRAGMENT_SHADERS: Record<ShaderPresetId, string> = {
  // 1. Prism Refraction (Default — replaces Prism Wave)
  "prism-wave": `
    ${FRAGMENT_HEADER}
    void main() {
      float aspect = u_resolution.x / max(u_resolution.y, 1.0);
      vec2 uv = (gl_FragCoord.xy * 2.0 - u_resolution) / min(u_resolution.x, u_resolution.y);
      float t = u_time * (0.4 + u_speed * 0.9);
      float intensity = 0.55 + u_intensity * 0.95;
      float energy = clamp(u_bass * 0.5 + u_mid * 0.3 + u_treble * 0.25, 0.0, 1.5);

      // Position glass prism slightly left of center (~0.41 in normalized [0..1] X)
      vec2 prismCenter = vec2(-0.18 * aspect, -0.04);
      vec3 col = stageBackdrop(uv - vec2(prismCenter.x * 0.65, 0.0), energy);

      vec3 cCyan = hueShift(vec3(0.133, 0.827, 0.933), u_colorShift);
      vec3 cViolet = hueShift(vec3(0.655, 0.545, 0.980), u_colorShift);
      vec3 cAmber = hueShift(vec3(0.961, 0.620, 0.043), u_colorShift);

      float triR = 0.44 + u_bass * 0.055;
      vec2 p = uv - prismCenter;
      float dTri = sdEquilateralTriangle(p, triR);

      // Key triangle vertices & optical contact points
      vec2 vApex = prismCenter + vec2(0.0, triR * 1.1547);
      vec2 vLeft = prismCenter + vec2(-triR, -triR * 0.57735);
      vec2 vRight = prismCenter + vec2(triR, -triR * 0.57735);
      vec2 pEntry = mix(vApex, vLeft, 0.54);
      vec2 pExitTop = mix(vApex, vRight, 0.41);
      vec2 pExitMid = mix(vApex, vRight, 0.55);
      vec2 pExitBot = mix(vApex, vRight, 0.69);

      // Incoming full-width master signal beam (far-left edge -aspect -> pEntry)
      float leftSpan = max(pEntry.x + aspect, 0.1);
      float inNorm = clamp((uv.x + aspect) / leftSpan, 0.0, 1.0);
      float leftMask = smoothstep(pEntry.x + 0.03, pEntry.x - 0.02, uv.x);

      // Gentle upward angle from far-left into the prism face
      float inBaseY = mix(pEntry.y - 0.26, pEntry.y, inNorm);

      // Combined raw master audio waveform (tapers cleanly to 0 at entry point)
      float inEnv = smoothstep(0.0, 0.12, inNorm) * smoothstep(1.0, 0.86, inNorm);
      float masterWave =
        sin(uv.x * 4.2 - t * 2.5) * (0.014 + u_bass * 0.058) +
        sin(uv.x * 9.5 - t * 4.1) * (0.008 + u_mid * 0.034) +
        sin(uv.x * 19.0 - t * 6.8) * (0.004 + u_treble * 0.018);
      float inY = inBaseY + masterWave * inEnv;
      float dInBeam = abs(uv.y - inY);

      // Traveling energy pulses moving left -> right along the incoming beam
      float travelPulse = pow(0.5 + 0.5 * sin(inNorm * 11.0 - t * 5.2), 6.0);
      float pulseBoost = travelPulse * (0.35 + u_bass * 1.15);
      float impactSurge = pow(0.5 + 0.5 * sin(11.0 - t * 5.2), 5.0) * (0.25 + u_bass * 0.85);

      float inCore = exp(-dInBeam * (68.0 - u_bass * 16.0)) * (0.95 + pulseBoost * 0.85 + u_intensity * 0.45);
      float inHalo = exp(-dInBeam / (0.06 + u_bass * 0.045 + travelPulse * 0.035)) * (0.18 + energy * 0.22 + pulseBoost * 0.24);
      vec3 silverBlue = vec3(0.76, 0.88, 1.0);
      col += (vec3(0.98, 0.99, 1.0) * inCore + silverBlue * inHalo) * leftMask * intensity;

      // Entry impact bloom flare (brightens as traveling pulses strike the glass)
      float dImpact = length(uv - pEntry);
      float impactEnergy = 0.48 + energy * 0.55 + impactSurge * 0.65;
      col += vec3(0.95, 0.98, 1.0) * exp(-dImpact * 14.0) * impactEnergy * intensity;
      col += silverBlue * exp(-dImpact * 6.5) * (0.16 + energy * 0.24 + impactSurge * 0.25) * intensity;

      // Three volumetric refracted spectrum waves exiting right face -> exact right edge (+aspect)
      float rightSpan = max(aspect - pExitMid.x, 0.1);
      float rightMask = smoothstep(pExitMid.x - 0.04, pExitMid.x + 0.06, uv.x);
      float outNorm = clamp((uv.x - pExitMid.x) / rightSpan, 0.0, 1.0);
      float outEnv = smoothstep(0.0, 0.14, outNorm);

      // Top: Cyan (Treble — tighter, faster shimmer)
      float yTop = mix(pExitTop.y, pExitTop.y + 0.48, outNorm)
        + sin(uv.x * 13.5 - t * 4.4) * (0.022 + u_treble * 0.115) * outEnv;
      float dTop = abs(uv.y - yTop);
      float coneTop = exp(-dTop / (0.065 + outNorm * 0.13 + u_treble * 0.06)) * (0.17 + u_treble * 0.25);
      float lineTop = exp(-dTop * (48.0 - u_treble * 12.0)) * (0.78 + u_treble * 0.95);
      col += cCyan * (coneTop + lineTop) * rightMask * intensity;

      // Middle: Violet (Mid — chords & snare)
      float yMid = mix(pExitMid.y, pExitMid.y + 0.02, outNorm)
        + sin(uv.x * 8.5 - t * 3.1) * (0.028 + u_mid * 0.15) * outEnv;
      float dMid = abs(uv.y - yMid);
      float coneMid = exp(-dMid / (0.075 + outNorm * 0.15 + u_mid * 0.07)) * (0.18 + u_mid * 0.27);
      float lineMid = exp(-dMid * (44.0 - u_mid * 10.0)) * (0.80 + u_mid * 0.95);
      col += cViolet * (coneMid + lineMid) * rightMask * intensity;

      // Bottom: Amber (Bass — wider, deeper volumetric bloom)
      float yBot = mix(pExitBot.y, pExitBot.y - 0.48, outNorm)
        + sin(uv.x * 5.2 - t * 2.1) * (0.034 + u_bass * 0.19) * outEnv;
      float dBot = abs(uv.y - yBot);
      float coneBot = exp(-dBot / (0.09 + outNorm * 0.18 + u_bass * 0.10)) * (0.19 + u_bass * 0.35);
      float lineBot = exp(-dBot * (38.0 - u_bass * 10.0)) * (0.82 + u_bass * 1.05);
      col += cAmber * (coneBot + lineBot) * rightMask * intensity;

      // Dimensional Glass Prism Interior & Pulse-Reactive Internal Dispersion Fan
      if (dTri < 0.0) {
        float glassShade = smoothstep(-0.35, 0.0, p.y);
        col = mix(col, u_bgCenter + vec3(0.05, 0.07, 0.12), 0.55);
        col += vec3(0.10, 0.13, 0.20) * glassShade * 0.45;

        float fanX = clamp((uv.x - pEntry.x) / max(pExitMid.x - pEntry.x, 0.05), 0.0, 1.0);
        float fanY = (uv.y - pEntry.y) / (0.10 + fanX * 0.35);
        float fanMask = exp(-fanY * fanY * 1.8) * smoothstep(0.0, 0.14, fanX);
        vec3 fanCol = mix(cAmber, mix(cViolet, cCyan, smoothstep(-0.2, 0.7, fanY)), smoothstep(-0.7, 0.3, fanY));
        col += mix(vec3(0.95), fanCol, fanX) * fanMask * (0.30 + energy * 0.32 + impactSurge * 0.28) * intensity;
      }

      // Prism gradient stroke + bass-reactive halo
      float edgeCore = exp(-abs(dTri) * (72.0 - u_bass * 14.0));
      float edgeHalo = exp(-abs(dTri) * 14.0) * (0.22 + u_bass * 0.45 + impactSurge * 0.18);
      float gradT = clamp((p.x + triR) / (2.0 * triR), 0.0, 1.0);
      vec3 strokeCol = mix(cCyan, mix(cViolet, cAmber, smoothstep(0.45, 1.0, gradT)), smoothstep(0.0, 0.65, gradT));
      col += strokeCol * (edgeCore * 1.15 + edgeHalo) * intensity;

      // Specular bevel highlight along top-left glass edge
      float dSpec = sdSegment(uv, vApex, vLeft);
      float specFade = smoothstep(vLeft.y, vApex.y, uv.y);
      col += vec3(1.0) * exp(-dSpec * 110.0) * specFade * 0.65;

      gl_FragColor = vec4(col, 1.0);
    }
  `,

  // 2. Prism Tunnel (Nested SDF Equilateral Triangles + Chromatic Aberration)
  "neon-tunnel": `
    ${FRAGMENT_HEADER}
    void main() {
      vec2 uv = (gl_FragCoord.xy * 2.0 - u_resolution) / min(u_resolution.x, u_resolution.y);
      float t = u_time * (0.35 + u_speed * 0.85);
      float intensity = 0.55 + u_intensity * 0.95;
      float energy = clamp(u_bass * 0.5 + u_mid * 0.3 + u_treble * 0.25, 0.0, 1.5);

      vec3 col = stageBackdrop(uv, energy);
      vec3 cCyan = hueShift(vec3(0.133, 0.827, 0.933), u_colorShift);
      vec3 cViolet = hueShift(vec3(0.655, 0.545, 0.980), u_colorShift);
      vec3 cAmber = hueShift(vec3(0.961, 0.620, 0.043), u_colorShift);

      // Gentle rotation & bass-reactive zoom pulse
      float zoomPulse = 1.0 - u_bass * 0.14;
      vec2 pBase = rot2(t * 0.18 + sin(t * 0.4) * 0.12) * (uv * zoomPulse);
      float aber = (0.008 + u_treble * 0.032) * intensity;

      // 8 nested perspective equilateral triangle rings flying toward viewer
      for (int i = 0; i < 8; i++) {
        float fi = float(i);
        float z = fract(fi / 8.0 - t * 0.32);
        float scale = mix(0.08, 2.35, z * z);
        float depthFade = smoothstep(0.02, 0.25, z) * smoothstep(1.0, 0.72, z);
        float twist = (1.0 - z) * (0.55 + u_mid * 0.45);
        vec2 pr = rot2(twist) * pBase;

        float dC = abs(sdEquilateralTriangle(pr, scale * (1.0 + aber)));
        float dV = abs(sdEquilateralTriangle(pr, scale));
        float dA = abs(sdEquilateralTriangle(pr, scale * (1.0 - aber)));

        float sharp = mix(42.0, 22.0, z);
        float eC = exp(-dC * sharp) + exp(-dC * 9.0) * 0.22;
        float eV = exp(-dV * sharp) + exp(-dV * 9.0) * 0.22;
        float eA = exp(-dA * sharp) + exp(-dA * 9.0) * 0.22;

        vec3 ringCol = cCyan * eC + cViolet * eV + cAmber * eA;
        col += ringCol * depthFade * (0.34 + u_bass * 0.26) * intensity;
      }

      // Subtle 3-way radial prism corner ribs reacting to Mid
      float ang = atan(pBase.y, pBase.x);
      float ribs = pow(max(0.0, cos(ang * 3.0 - 1.5708)), 16.0);
      float rDist = length(pBase);
      col += cViolet * ribs * smoothstep(0.08, 0.9, rDist) * exp(-rDist * 0.9) * (0.14 + u_mid * 0.55) * intensity;

      // Central vanishing-point core glow
      col += mix(vec3(0.92, 0.96, 1.0), cCyan, 0.45) * exp(-rDist * 6.5) * (0.28 + u_bass * 0.45) * intensity;

      gl_FragColor = vec4(col, 1.0);
    }
  `,

  // 3. Crystal Lattice (Isometric Faceted Triangular Prism Lattice + Caustics)
  "plasma-grid": `
    ${FRAGMENT_HEADER}
    void main() {
      vec2 uv = (gl_FragCoord.xy * 2.0 - u_resolution) / min(u_resolution.x, u_resolution.y);
      float t = u_time * (0.35 + u_speed * 0.8);
      float intensity = 0.55 + u_intensity * 0.95;
      float energy = clamp(u_bass * 0.5 + u_mid * 0.3 + u_treble * 0.25, 0.0, 1.5);

      vec3 col = stageBackdrop(uv, energy);
      vec3 cCyan = hueShift(vec3(0.133, 0.827, 0.933), u_colorShift);
      vec3 cViolet = hueShift(vec3(0.655, 0.545, 0.980), u_colorShift);
      vec3 cAmber = hueShift(vec3(0.961, 0.620, 0.043), u_colorShift);

      // Isometric triangular lattice coordinate transform
      float scale = 3.2 + u_bass * 0.55;
      vec2 p = (rot2(0.12 * sin(t * 0.25)) * uv) * scale + vec2(t * 0.22, -t * 0.14);

      // Skew into equilateral triangle grid
      vec2 skew = vec2(p.x - p.y * 0.5773503, p.y * 1.1547005);
      vec2 cell = floor(skew);
      vec2 f = fract(skew);

      // Determine upper vs lower triangle facet inside each rhombus cell
      float isUpper = step(1.0, f.x + f.y);
      vec2 triCoord = mix(f, 1.0 - f, isUpper);
      float dEdge = min(min(triCoord.x, triCoord.y), 1.0 - triCoord.x - triCoord.y);

      // Per-facet pseudo-random phase for glass refraction angle
      vec2 facetId = cell + vec2(isUpper * 0.5, isUpper * 0.5);
      float facetHash = fract(sin(dot(facetId, vec2(127.1, 311.7))) * 43758.5453);

      // Flowing audio-reactive caustic light pools refracted per facet
      float wave1 = sin(uv.x * 2.8 + uv.y * 1.9 + t * 1.4 + facetHash * 3.14);
      float wave2 = cos(uv.x * 2.1 - uv.y * 3.2 - t * 1.1 + facetHash * 6.28);
      float caustic = pow(clamp(0.5 + 0.25 * (wave1 + wave2), 0.0, 1.0), 2.2);

      vec3 facetCol = mix(cCyan, cViolet, smoothstep(0.15, 0.65, facetHash));
      facetCol = mix(facetCol, cAmber, smoothstep(0.65, 0.98, facetHash));

      // Facet interior caustic shimmer (swells with Bass React)
      col += facetCol * caustic * (0.20 + u_bass * 0.52 + u_mid * 0.22) * intensity;

      // Crisp crystalline facet edges (brightened by Mid & Treble React)
      float edgeLine = exp(-dEdge * 38.0);
      float edgeGlow = exp(-dEdge * 10.0) * 0.28;
      vec3 edgeCol = mix(cCyan, cViolet, 0.5 + 0.5 * sin(t + facetHash * 6.28));
      edgeCol = mix(edgeCol, vec3(0.95, 0.98, 1.0), u_treble * 0.45);
      col += edgeCol * (edgeLine * (0.42 + u_mid * 0.65 + u_treble * 0.75) + edgeGlow * (0.25 + u_mid * 0.45)) * intensity;

      // Subtle vignette to frame the crystal lattice
      float vig = smoothstep(1.9, 0.35, length(uv));
      col *= (0.45 + 0.55 * vig);

      gl_FragColor = vec4(col, 1.0);
    }
  `,

  // 4. Prism Pulse (Centered Glass Triangle + Expanding Triangular Shockwaves)
  "void-pulse": `
    ${FRAGMENT_HEADER}
    void main() {
      vec2 uv = (gl_FragCoord.xy * 2.0 - u_resolution) / min(u_resolution.x, u_resolution.y);
      float t = u_time * (0.45 + u_speed * 0.85);
      float intensity = 0.55 + u_intensity * 0.95;
      float energy = clamp(u_bass * 0.5 + u_mid * 0.3 + u_treble * 0.25, 0.0, 1.5);

      vec3 col = stageBackdrop(uv, energy);
      vec3 cCyan = hueShift(vec3(0.133, 0.827, 0.933), u_colorShift);
      vec3 cViolet = hueShift(vec3(0.655, 0.545, 0.980), u_colorShift);
      vec3 cAmber = hueShift(vec3(0.961, 0.620, 0.043), u_colorShift);

      vec2 center = vec2(0.0, -0.05);
      vec2 p = uv - center;
      float triR = 0.32 + u_bass * 0.095 + sin(t * 2.0) * 0.012;
      float dTri = sdEquilateralTriangle(p, triR);

      // Expanding concentric triangular shockwaves on Bass peaks
      if (dTri > 0.0) {
        for (int i = 0; i < 4; i++) {
          float fi = float(i);
          float phase = fract(t * 0.42 + fi * 0.25);
          float waveDist = phase * (1.25 + u_bass * 0.35);
          float ringD = abs(dTri - waveDist);
          float fade = (1.0 - phase) * (1.0 - phase);
          float ring = exp(-ringD * (48.0 - u_bass * 12.0));
          vec3 ringCol = mix(cCyan, mix(cViolet, cAmber, phase), smoothstep(0.0, 0.7, phase));
          col += ringCol * ring * fade * (0.45 + u_bass * 1.15) * intensity;
        }
      }

      // Outer chromatic prism aura driven by Mid React
      float aura = exp(-max(dTri, 0.0) * (4.2 - min(u_mid * 1.5, 2.2)));
      float ang = atan(p.y, p.x);
      vec3 auraCol = mix(cCyan, cViolet, 0.5 + 0.5 * sin(ang + t * 0.8));
      auraCol = mix(auraCol, cAmber, 0.35 + 0.35 * cos(ang * 2.0 - t * 0.6));
      col += auraCol * aura * (0.22 + u_mid * 0.55) * intensity;

      // Glass triangle interior
      if (dTri < 0.0) {
        float innerGlow = smoothstep(-0.32, 0.0, dTri);
        col = mix(col, u_bgCenter + vec3(0.06, 0.08, 0.14), 0.55);
        col += mix(cViolet, cCyan, 0.5 + 0.5 * p.y / max(triR, 0.1)) * innerGlow * (0.20 + energy * 0.28) * intensity;
      }

      // Crisp gradient triangle outline
      float gradT = clamp((p.x + triR) / (2.0 * triR), 0.0, 1.0);
      vec3 strokeCol = mix(cCyan, mix(cViolet, cAmber, smoothstep(0.45, 1.0, gradT)), smoothstep(0.0, 0.65, gradT));
      float outline = exp(-abs(dTri) * 74.0) * 1.2 + exp(-abs(dTri) * 16.0) * (0.26 + u_bass * 0.45);
      col += strokeCol * outline * intensity;

      // Vertex light flares driven by Treble React
      vec2 v0 = vec2(0.0, triR * 1.1547);
      vec2 v1 = vec2(-triR, -triR * 0.57735);
      vec2 v2 = vec2(triR, -triR * 0.57735);
      float flareBoost = (0.24 + u_treble * 0.85) * intensity;
      col += cCyan * exp(-length(p - v0) * 16.0) * flareBoost;
      col += cViolet * exp(-length(p - v1) * 16.0) * flareBoost;
      col += cAmber * exp(-length(p - v2) * 16.0) * flareBoost;

      // Specular top-left bevel edge
      float dSpec = sdSegment(p, v0, v1);
      float specFade = smoothstep(v1.y, v0.y, p.y);
      col += vec3(1.0) * exp(-dSpec * 105.0) * specFade * 0.6;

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
    uBgCenter: gl.getUniformLocation(program, "u_bgCenter"),
    uBgEdge: gl.getUniformLocation(program, "u_bgEdge"),
    uBgGlow: gl.getUniformLocation(program, "u_bgGlow"),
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

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let frameId = 0;
    let activePresetId: ShaderPresetId | null = null;
    let frameCount = 0;
    let lastFpsSampleMs = performance.now();
    const startMs = lastFpsSampleMs;

    const renderFrame = (nowMs: number) => {
      const elapsedSec = (nowMs - startMs) / 1000;
      const bands = readAudioFrequencyBands();
      const u = uniformsRef.current;
      const bg = readActiveThemeBackdrop();
      const effectiveSpeed = prefersReducedMotion ? u.speed * 0.25 : u.speed;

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
        gl.uniform1f(preset.uSpeed, effectiveSpeed);
        gl.uniform1f(preset.uColorShift, u.colorShift);
        gl.uniform3f(preset.uBgCenter, bg.center[0], bg.center[1], bg.center[2]);
        gl.uniform3f(preset.uBgEdge, bg.edge[0], bg.edge[1], bg.edge[2]);
        gl.uniform3f(preset.uBgGlow, bg.glow[0], bg.glow[1], bg.glow[2]);

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else {
        gl.clearColor(bg.edge[0], bg.edge[1], bg.edge[2], 1);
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