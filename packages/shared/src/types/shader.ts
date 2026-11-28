export type ShaderPresetId = "prism-wave" | "neon-tunnel" | "plasma-grid" | "void-pulse";

export interface AudioFrequencyBands {
  bass: number;
  mid: number;
  treble: number;
}

export interface ShaderUniforms {
  presetId: ShaderPresetId;
  intensity: number;
  speed: number;
  colorShift: number;
  bassReactivity: number;
  midReactivity: number;
  trebleReactivity: number;
}
