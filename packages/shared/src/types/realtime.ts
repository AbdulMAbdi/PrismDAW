import type { Channel, Pattern, PianoNote, SongClip, TransportState } from "./daw";
import type { ShaderUniforms } from "./shader";

export type UserRole = "HOST" | "PERFORMER" | "SPECTATOR";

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
  channels: Record<string, Channel>;
  patterns: Record<string, Pattern>;
  songClips: Record<string, SongClip>;
  transport: TransportState;
  shaderUniforms: ShaderUniforms;
  presence: PresenceUser[];
  chatMessages: ChatMessage[];
}

export type ClientMessage =
  | { type: "ROOM_JOIN"; roomId: string; displayName: string }
  | { type: "SYNC_REQUEST"; lastSeq?: number }
  | {
      type: "PATTERN_STEP_TOGGLE";
      patternId: string;
      channelId: string;
      stepIndex: number;
      active: boolean;
      velocity?: number;
    }
  | { type: "PATTERN_UPSERT"; pattern: Pattern }
  | { type: "NOTE_UPSERT"; patternId: string; channelId: string; note: PianoNote }
  | { type: "NOTE_DELETE"; patternId: string; channelId: string; noteId: string }
  | { type: "SONG_CLIP_UPSERT"; clip: SongClip }
  | { type: "SONG_CLIP_DELETE"; clipId: string }
  | { type: "TRANSPORT_UPDATE"; patch: Partial<TransportState> }
  | { type: "PATTERN_LOCK_ACQUIRE"; patternId: string }
  | { type: "PATTERN_LOCK_RELEASE"; patternId: string }
  | { type: "SHADER_UNIFORMS_UPDATE"; patch: Partial<ShaderUniforms> }
  | { type: "CHAT_SEND"; content: string }
  | { type: "VOICE_STATE_UPDATE"; isInVoice: boolean; isMuted: boolean }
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
  | { type: "ROOM_STATE_SYNC"; seq: number; snapshot: RoomSnapshot }
  | {
      type: "PATTERN_STEP_UPDATED";
      seq: number;
      actorId: string;
      patternId: string;
      channelId: string;
      stepIndex: number;
      active: boolean;
      velocity?: number;
    }
  | { type: "PATTERN_UPSERTED"; seq: number; actorId: string; pattern: Pattern }
  | {
      type: "NOTE_UPSERT";
      seq: number;
      actorId: string;
      patternId: string;
      channelId: string;
      note: PianoNote;
    }
  | {
      type: "NOTE_DELETE";
      seq: number;
      actorId: string;
      patternId: string;
      channelId: string;
      noteId: string;
    }
  | { type: "SONG_CLIP_UPSERTED"; seq: number; actorId: string; clip: SongClip }
  | { type: "SONG_CLIP_DELETED"; seq: number; actorId: string; clipId: string }
  | { type: "TRANSPORT_UPDATED"; seq: number; actorId: string; patch: Partial<TransportState> }
  | { type: "PATTERN_LOCK_CHANGED"; patternId: string; lockedByUserId: string | null }
  | { type: "SHADER_UNIFORMS_UPDATED"; actorId: string; patch: Partial<ShaderUniforms> }
  | { type: "PRESENCE_SYNC"; users: PresenceUser[] }
  | { type: "CHAT_BROADCAST"; message: ChatMessage }
  | { type: "EVENT_LOG_APPEND"; entry: EventLogEntry }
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
