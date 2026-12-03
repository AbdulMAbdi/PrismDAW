import type { WavBitDepth } from "@prismdaw/shared";

/**
 * Pure PCM-to-WAV serializer (no Web Audio / DOM dependencies).
 */
export function encodePcmToWav(
  channels: Float32Array[],
  sampleRate: number,
  bitDepth: WavBitDepth,
): Uint8Array {
  // TODO(audio): validate non-empty channels/sampleRate, write 44-byte RIFF/WAVE header, interleave Float32Array frames, and quantize to 16-bit or 24-bit signed little-endian PCM
  void channels;
  void sampleRate;
  void bitDepth;
  return new Uint8Array(0);
}
