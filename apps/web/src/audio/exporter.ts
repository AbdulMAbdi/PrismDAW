import type { Channel, Pattern, PlaybackMode, SongClip } from "@prismdaw/shared";

export interface ExportSongOptions {
  bpm: number;
  mode: PlaybackMode;
  channels: Record<string, Channel>;
  patterns: Record<string, Pattern>;
  songClips: Record<string, SongClip>;
  activePatternId: string | null;
  sampleRate?: number;
}

export async function exportSongToWav(options: ExportSongOptions): Promise<Blob> {
  // TODO(audio): render arrangement offline via OfflineAudioContext
  void options;
  return new Blob([], { type: "audio/wav" });
}
