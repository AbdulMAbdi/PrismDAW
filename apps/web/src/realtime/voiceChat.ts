import type { ClientMessage, ServerMessage } from "@prismdaw/shared";

export type VoiceSignalSender = (message: ClientMessage) => void;

export interface VoiceChatConfig {
  iceServers?: RTCIceServer[];
  sendSignal?: VoiceSignalSender;
}

export interface VoiceChatState {
  isConnected: boolean;
  isTalking: boolean;
  isMuted: boolean;
  mutedPeerIds: string[];
}

export class VoiceChatManager {
  private readonly peers = new Map<string, RTCPeerConnection>();
  private readonly mutedPeers = new Set<string>();
  private localStream: MediaStream | null = null;
  private isTalking = false;
  private isMuted = false;

  constructor(private readonly config: VoiceChatConfig = {}) {}

  async startPushToTalk(): Promise<void> {
    this.isTalking = true;
    // TODO(webrtc): acquire microphone MediaStream via navigator.mediaDevices.getUserMedia({ audio: true })
    // TODO(webrtc): enable outbound audio track, attach speaking-level AnalyserNode metering, and emit VOICE_STATE_UPDATE
    void this.localStream;
    void this.config;
  }

  stopPushToTalk(): void {
    this.isTalking = false;
    // TODO(webrtc): disable outbound microphone track (keep peer connections warm) and emit VOICE_STATE_UPDATE
  }

  togglePeerMute(peerUserId: string): boolean {
    if (this.mutedPeers.has(peerUserId)) {
      this.mutedPeers.delete(peerUserId);
      // TODO(webrtc): unmute remote peer audio element / GainNode
      return false;
    }

    this.mutedPeers.add(peerUserId);
    // TODO(webrtc): mute remote peer audio element / GainNode
    return true;
  }

  async handleSignalingMessage(message: ServerMessage): Promise<void> {
    switch (message.type) {
      case "WEBRTC_OFFER":
        // TODO(webrtc): create/reuse RTCPeerConnection for message.fromUserId, setRemoteDescription, createAnswer, and send WEBRTC_ANSWER
        break;
      case "WEBRTC_ANSWER":
        // TODO(webrtc): apply remote SDP answer to peers.get(message.fromUserId)
        break;
      case "WEBRTC_ICE_CANDIDATE":
        // TODO(webrtc): addIceCandidate to peers.get(message.fromUserId) (or queue until remoteDescription is set)
        break;
      default:
        break;
    }
  }

  getPeerConnection(peerUserId: string): RTCPeerConnection | undefined {
    return this.peers.get(peerUserId);
  }

  getState(): VoiceChatState {
    return {
      isConnected: this.peers.size > 0,
      isTalking: this.isTalking,
      isMuted: this.isMuted,
      mutedPeerIds: Array.from(this.mutedPeers),
    };
  }

  destroy(): void {
    for (const peer of this.peers.values()) {
      peer.close();
    }
    this.peers.clear();
    this.mutedPeers.clear();
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        track.stop();
      }
      this.localStream = null;
    }
    this.isTalking = false;
    this.isMuted = false;
    // TODO(webrtc): tear down speaking-level AudioContext meter and notify room via VOICE_STATE_UPDATE
  }
}

export function useVoiceChat(): VoiceChatState {
  // TODO(webrtc): manage VoiceChatManager singleton lifecycle, subscribe to JamRoomSocket WebRTC frames, and bind Space/PTT key listeners
  return {
    isConnected: false,
    isTalking: false,
    isMuted: false,
    mutedPeerIds: [],
  };
}
