import type { WavBitDepth } from "@prismdaw/shared";

const WAV_HEADER_BYTES = 44;

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function clampSample(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value > 1) return 1;
  if (value < -1) return -1;
  return value;
}

/**
 * Pure PCM-to-WAV serializer (no Web Audio / DOM dependencies).
 * Produces a standard 44-byte RIFF/WAVE header followed by interleaved
 * 16-bit or 24-bit signed little-endian PCM frames.
 */
export function encodePcmToWav(
  channels: Float32Array[],
  sampleRate: number,
  bitDepth: WavBitDepth,
): Uint8Array {
  if (channels.length === 0) {
    throw new Error("encodePcmToWav requires at least one audio channel.");
  }

  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new Error(`Invalid sampleRate: ${sampleRate}. Expected a positive number.`);
  }

  if (bitDepth !== 16 && bitDepth !== 24) {
    throw new Error(`Unsupported WAV bit depth: ${String(bitDepth)}. Expected 16 or 24.`);
  }

  const firstChannel = channels[0];
  if (!firstChannel || firstChannel.length === 0) {
    throw new Error("encodePcmToWav requires non-empty channel buffers.");
  }

  const numChannels = channels.length;
  const frameCount = firstChannel.length;

  for (let ch = 1; ch < numChannels; ch += 1) {
    const channelData = channels[ch];
    if (!channelData || channelData.length !== frameCount) {
      throw new Error(
        `Channel ${ch} length (${channelData?.length ?? 0}) does not match channel 0 length (${frameCount}).`,
      );
    }
  }

  const normalizedSampleRate = Math.round(sampleRate);
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = normalizedSampleRate * blockAlign;
  const dataByteLength = frameCount * blockAlign;
  // RIFF chunks are word-aligned; add 1 pad byte if dataByteLength is odd (e.g., 24-bit mono with odd frames)
  const padByte = dataByteLength % 2;
  const totalByteLength = WAV_HEADER_BYTES + dataByteLength + padByte;

  const buffer = new ArrayBuffer(totalByteLength);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // RIFF chunk descriptor (bytes 0..11)
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataByteLength + padByte, true);
  writeAscii(view, 8, "WAVE");

  // fmt sub-chunk (bytes 12..35)
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat: 1 = linear PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, normalizedSampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);

  // data sub-chunk (bytes 36..43)
  writeAscii(view, 36, "data");
  view.setUint32(40, dataByteLength, true);

  // Interleave & quantize PCM frames
  let offset = WAV_HEADER_BYTES;

  if (bitDepth === 16) {
    for (let frame = 0; frame < frameCount; frame += 1) {
      for (let ch = 0; ch < numChannels; ch += 1) {
        const sample = clampSample(channels[ch]?.[frame] ?? 0);
        const int16 =
          sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
        view.setInt16(offset, Math.max(-0x8000, Math.min(0x7fff, int16)), true);
        offset += 2;
      }
    }
  } else {
    for (let frame = 0; frame < frameCount; frame += 1) {
      for (let ch = 0; ch < numChannels; ch += 1) {
        const sample = clampSample(channels[ch]?.[frame] ?? 0);
        const int24 =
          sample < 0 ? Math.round(sample * 0x800000) : Math.round(sample * 0x7fffff);
        const clamped = Math.max(-0x800000, Math.min(0x7fffff, int24));
        bytes[offset] = clamped & 0xff;
        bytes[offset + 1] = (clamped >> 8) & 0xff;
        bytes[offset + 2] = (clamped >> 16) & 0xff;
        offset += 3;
      }
    }
  }

  return bytes;
}