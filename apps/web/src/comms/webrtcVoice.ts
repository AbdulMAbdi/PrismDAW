import type { ClientMessage } from "@prismdaw/shared";

export type VoiceSignalSender = (message: ClientMessage) => void;

export class VoiceMeshManager {
  private isMuted = false;
  private pushToTalk = true;
  private activeRoomId: string | null = null;

  constructor(private readonly sendSignal?: VoiceSignalSender) {}

  async joinVoice(roomId: string): Promise<void> {
    this.activeRoomId = roomId;
    // TODO(webrtc): manage P2P RTCPeerConnection mesh, STUN/TURN config, and speaking-level detection
    void this.sendSignal;
  }

  leaveVoice(): void {
    // TODO(webrtc): close all active RTCPeerConnections and stop local MediaStream tracks
    this.activeRoomId = null;
  }

  toggleMute(): boolean {
    this.isMuted = !this.isMuted;
    // TODO(webrtc): toggle local audio track enabled state and notify room via VOICE_STATE_UPDATE
    return this.isMuted;
  }

  setPushToTalk(enabled: boolean): void {
    this.pushToTalk = enabled;
    // TODO(webrtc): bind push-to-talk key/button gating to outbound microphone track
  }

  getState(): { roomId: string | null; isMuted: boolean; pushToTalk: boolean } {
    return {
      roomId: this.activeRoomId,
      isMuted: this.isMuted,
      pushToTalk: this.pushToTalk,
    };
  }
}
