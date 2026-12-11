import {
  DEFAULT_SONG_TITLE,
  getSongDisplayTitle,
  normalizeRoomSnapshot,
} from "@prismdaw/shared";
import type {
  Channel,
  MixerState,
  Pattern,
  RoomSnapshot,
  ShaderUniforms,
  SongClip,
  TransportState,
} from "@prismdaw/shared";

export interface RoomDraftPayload {
  roomId: string;
  savedAt: number;
  songTitle: string;
  channels: Record<string, Channel>;
  patterns: Record<string, Pattern>;
  songClips: SongClip[];
  transport: TransportState;
  shaderUniforms: ShaderUniforms;
  mixer?: MixerState;
}

const DRAFT_KEY_PREFIX = "prism.roomDraft.";

export function getRoomDraftStorageKey(roomId: string): string {
  return `${DRAFT_KEY_PREFIX}${roomId}`;
}

export function hasMusicalContent(state: {
  patterns: Record<string, Pattern>;
  songClips: SongClip[];
}): boolean {
  if (state.songClips.length > 0) return true;

  const patternList = Object.values(state.patterns);
  if (patternList.length > 1) return true;

  for (const pattern of patternList) {
    for (const steps of Object.values(pattern.stepsByChannel ?? {})) {
      if (steps.some((step) => step.active)) {
        return true;
      }
    }
    for (const notes of Object.values(pattern.notesByChannel ?? {})) {
      if (notes.length > 0) {
        return true;
      }
    }
  }

  return false;
}

export function loadRoomDraft(roomId: string): RoomDraftPayload | null {
  if (typeof window === "undefined" || !roomId.trim()) return null;
  try {
    const raw = window.localStorage.getItem(getRoomDraftStorageKey(roomId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RoomDraftPayload> | null;
    if (!parsed || typeof parsed !== "object") return null;
    if (!parsed.patterns || typeof parsed.patterns !== "object") return null;
    if (!parsed.channels || typeof parsed.channels !== "object") return null;

    const normalized = normalizeRoomSnapshot({
      roomId,
      songTitle: parsed.songTitle ?? DEFAULT_SONG_TITLE,
      channels: parsed.channels,
      patterns: parsed.patterns,
      songClips: Array.isArray(parsed.songClips) ? parsed.songClips : [],
      transport: parsed.transport,
      shaderUniforms: parsed.shaderUniforms,
      ...(parsed.mixer ? { mixer: parsed.mixer } : {}),
      presence: [],
      chatMessages: [],
    } as RoomSnapshot);

    return {
      roomId,
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : Date.now(),
      songTitle: getSongDisplayTitle(normalized.songTitle ?? DEFAULT_SONG_TITLE),
      channels: normalized.channels,
      patterns: normalized.patterns,
      songClips: normalized.songClips,
      transport: {
        ...normalized.transport,
        isPlaying: false,
        currentStep: 0,
        songBar: 0,
      },
      shaderUniforms: normalized.shaderUniforms,
      ...(normalized.mixer ? { mixer: normalized.mixer } : {}),
    };
  } catch {
    return null;
  }
}

export function saveRoomDraft(
  roomId: string,
  state: Pick<
    RoomDraftPayload,
    "songTitle" | "channels" | "patterns" | "songClips" | "transport" | "shaderUniforms" | "mixer"
  >,
): void {
  if (typeof window === "undefined" || !roomId.trim()) return;
  try {
    const payload: RoomDraftPayload = {
      roomId,
      savedAt: Date.now(),
      songTitle: getSongDisplayTitle(state.songTitle),
      channels: state.channels,
      patterns: state.patterns,
      songClips: state.songClips,
      transport: {
        ...state.transport,
        isPlaying: false,
        currentStep: 0,
        songBar: 0,
      },
      shaderUniforms: state.shaderUniforms,
      ...(state.mixer ? { mixer: state.mixer } : {}),
    };
    window.localStorage.setItem(getRoomDraftStorageKey(roomId), JSON.stringify(payload));
  } catch {
    // Ignore storage quota or restricted browsing context errors
  }
}

export function clearRoomDraft(roomId: string): void {
  if (typeof window === "undefined" || !roomId.trim()) return;
  try {
    window.localStorage.removeItem(getRoomDraftStorageKey(roomId));
  } catch {
    // Ignore storage errors
  }
}
