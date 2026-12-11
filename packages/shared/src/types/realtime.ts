import type { Channel, Pattern, PianoNote, SongClip, TransportState } from "./daw";
import type { MixerEffectSlot, MixerInsert, MixerState } from "./mixer";
import type { ShaderUniforms } from "./shader";

export type UserRole = "HOST" | "PERFORMER" | "SPECTATOR";

export type ConnectionStatus = "disconnected" | "connecting" | "connected" | "reconnecting";

export interface PresenceUser {
  userId: string;
  displayName: string;
  role: UserRole;
  color: string;
  activePatternId: string | null;
  isInVoice: boolean;
  isMuted: boolean;
  isSpeaking: boolean;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  userId: string;
  displayName: string;
  content: string;
  timestamp: string;
}

export interface EventLogEntry {
  id: string;
  roomId: string;
  actorId: string | null;
  actorName: string;
  eventType: string;
  summary: string;
  timestamp: string;
}

export interface RoomSnapshot {
  roomId: string;
  /** User-facing session/song title; defaults to "Untitled Session" when omitted. */
  songTitle?: string;
  /** Optional alias for user-facing studio name in saved JSON snapshots. */
  studioName?: string;
  hostUserId?: string | null;
  channels: Record<string, Channel>;
  patterns: Record<string, Pattern>;
  songClips: SongClip[];
  transport: TransportState;
  shaderUniforms: ShaderUniforms;
  /** Optional FL-style Mixer state (Master + Inserts 1–12); defaults to neutral unity mixer when omitted. */
  mixer?: MixerState;
  presence: PresenceUser[];
  chatMessages: ChatMessage[];
}

export type ClientMessage =
  | { type: "ROOM_JOIN"; roomId: string; displayName: string }
  | { type: "SYNC_REQUEST"; lastSeq?: number }
  | {
    type: "ROOM_STATE_REPLACE";
    snapshot: Pick<
      RoomSnapshot,
      "songTitle" | "channels" | "patterns" | "songClips" | "transport" | "shaderUniforms" | "mixer"
    >;
  }
  | {
    type: "PATTERN_STEP_TOGGLE";
    patternId: string;
    channelId: string;
    stepIndex: number;
    active: boolean;
    velocity?: number;
  }
  | { type: "PATTERN_UPSERT"; pattern: Pattern }
  | { type: "PATTERN_LENGTH_UPDATE"; patternId: string; lengthSteps: number }
  | { type: "NOTE_UPSERT"; patternId: string; channelId: string; note: PianoNote }
  | { type: "NOTE_DELETE"; patternId: string; channelId: string; noteId: string }
  | { type: "CHANNEL_REVERB_UPDATE"; patternId: string; channelId: string; reverbSend: number }
  | { type: "CHANNEL_ADD"; patternId?: string; channel: Channel }
  | { type: "CHANNEL_REMOVE"; patternId?: string; channelId: string }
  | { type: "CHANNEL_REORDER"; patternId?: string; channelIds: string[] }
  | { type: "CHANNEL_VOLUME_UPDATE"; patternId: string; channelId: string; volume: number }
  | { type: "CHANNEL_MIXER_ROUTE_UPDATE"; patternId: string; channelId: string; mixerTrack: number }
  | {
    type: "MIXER_INSERT_UPDATE";
    insertId: number;
    patch: Partial<Pick<MixerInsert, "name" | "volume" | "pan" | "muted" | "solo">>;
  }
  | { type: "MIXER_FX_UPDATE"; insertId: number; effects: MixerEffectSlot[] }
  | { type: "PATTERN_RENAME"; patternId: string; name: string }
  | { type: "SONG_RENAME"; title: string }
  | { type: "SONG_CLIP_UPSERT"; clip: SongClip }
  | { type: "SONG_CLIP_DELETE"; clipId: string }
  | { type: "TRANSPORT_UPDATE"; patch: Partial<TransportState> }
  | { type: "PATTERN_LOCK_ACQUIRE"; patternId: string }
  | { type: "PATTERN_LOCK_RELEASE"; patternId: string }
  | { type: "SHADER_UNIFORMS_UPDATE"; patch: Partial<ShaderUniforms> }
  | {
    type: "PRESENCE_UPDATE";
    patch: Partial<
      Pick<PresenceUser, "displayName" | "activePatternId" | "isInVoice" | "isMuted" | "isSpeaking">
    >;
  }
  | { type: "CHAT_SEND"; content: string }
  // Validated by JamRoomDO: VOICE_STATE_UPDATE defaults isSpeaking to false when omitted;
  // WebRTC SDP/ICE frames require a non-empty targetUserId and non-empty sdp/candidate string.
  | { type: "VOICE_STATE_UPDATE"; isInVoice: boolean; isMuted: boolean; isSpeaking?: boolean }
  | { type: "WEBRTC_OFFER"; targetUserId: string; sdp: string }
  | { type: "WEBRTC_ANSWER"; targetUserId: string; sdp: string }
  | {
    type: "WEBRTC_ICE_CANDIDATE";
    targetUserId: string;
    candidate: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
  };

export type ServerMessage =
  | {
    type: "ROOM_SNAPSHOT";
    seq: number;
    senderId: string;
    localUserId?: string;
    snapshot: RoomSnapshot;
  }
  | {
    type: "PATTERN_STEP_TOGGLE";
    seq: number;
    senderId: string;
    patternId: string;
    channelId: string;
    stepIndex: number;
    active: boolean;
    velocity?: number;
  }
  | { type: "PATTERN_UPSERT"; seq: number; senderId: string; pattern: Pattern }
  | {
    type: "PATTERN_LENGTH_UPDATE";
    seq: number;
    senderId: string;
    patternId: string;
    lengthSteps: number;
  }
  | {
    type: "NOTE_UPSERT";
    seq: number;
    senderId: string;
    patternId: string;
    channelId: string;
    note: PianoNote;
  }
  | {
    type: "NOTE_DELETE";
    seq: number;
    senderId: string;
    patternId: string;
    channelId: string;
    noteId: string;
  }
  | {
    type: "CHANNEL_REVERB_UPDATE";
    seq: number;
    senderId: string;
    patternId: string;
    channelId: string;
    reverbSend: number;
  }
  | { type: "CHANNEL_ADD"; seq: number; senderId: string; patternId?: string; channel: Channel }
  | { type: "CHANNEL_REMOVE"; seq: number; senderId: string; patternId?: string; channelId: string }
  | {
    type: "CHANNEL_REORDER";
    seq: number;
    senderId: string;
    patternId?: string;
    channelIds: string[];
  }
  | {
    type: "CHANNEL_VOLUME_UPDATE";
    seq: number;
    senderId: string;
    patternId: string;
    channelId: string;
    volume: number;
  }
  | {
    type: "CHANNEL_MIXER_ROUTE_UPDATE";
    seq: number;
    senderId: string;
    patternId: string;
    channelId: string;
    mixerTrack: number;
  }
  | {
    type: "MIXER_INSERT_UPDATE";
    seq: number;
    senderId: string;
    insertId: number;
    patch: Partial<Pick<MixerInsert, "name" | "volume" | "pan" | "muted" | "solo">>;
  }
  | {
    type: "MIXER_FX_UPDATE";
    seq: number;
    senderId: string;
    insertId: number;
    effects: MixerEffectSlot[];
  }
  | { type: "PATTERN_RENAME"; seq: number; senderId: string; patternId: string; name: string }
  | { type: "SONG_RENAME"; seq: number; senderId: string; title: string }
  | { type: "SONG_CLIP_UPSERT"; seq: number; senderId: string; clip: SongClip }
  | { type: "SONG_CLIP_DELETE"; seq: number; senderId: string; clipId: string }
  | { type: "TRANSPORT_UPDATE"; seq: number; senderId: string; patch: Partial<TransportState> }
  | { type: "PATTERN_LOCK_CHANGED"; seq: number; senderId: string; patternId: string; lockedByUserId: string | null }
  | {
    type: "SHADER_UNIFORMS_UPDATE";
    seq: number;
    senderId: string;
    patch: Partial<ShaderUniforms>;
  }
  | { type: "PRESENCE_UPDATE"; seq: number; senderId: string; users: PresenceUser[] }
  | { type: "CHAT_MESSAGE"; seq: number; senderId: string; message: ChatMessage }
  | { type: "EVENT_LOG_APPEND"; seq: number; senderId: string; entry: EventLogEntry }
  // Handled by JamRoomDO: WEBRTC_* frames route point-to-point only to sockets matching
  // targetUserId with fromUserId set to the sender; VOICE_STATE_UPDATE increments seq and
  // broadcasts room-wide so clients update peer voice flags without echoing own deltas.
  | {
    type: "VOICE_STATE_UPDATE";
    seq: number;
    senderId: string;
    userId: string;
    isInVoice: boolean;
    isMuted: boolean;
    isSpeaking: boolean;
  }
  | { type: "WEBRTC_OFFER"; fromUserId: string; sdp: string }
  | { type: "WEBRTC_ANSWER"; fromUserId: string; sdp: string }
  | {
    type: "WEBRTC_ICE_CANDIDATE";
    fromUserId: string;
    candidate: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
  }
  | { type: "ERROR"; code: string; message: string };