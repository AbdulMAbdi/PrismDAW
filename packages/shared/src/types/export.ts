export type WavExportScope = "pattern" | "song";
export type WavSampleRate = 44100 | 48000;
export type WavBitDepth = 16 | 24;

export interface WavExportOptions {
  scope: WavExportScope;
  sampleRate: WavSampleRate;
  bitDepth: WavBitDepth;
}
