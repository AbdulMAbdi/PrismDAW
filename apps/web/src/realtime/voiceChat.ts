import { useState } from "react";
import type { ClientMessage, ServerMessage } from "@prismdaw/shared";
import { getJamRoomSocket } from "@/realtime/jamRoomSocket";
import { useJamStore } from "@/store/useJamStore";

export type VoiceSignalSender = (message: ClientMessage) => void;

export interface VoiceChatConfig {
  iceServers?: RTCIceServer[];
  sendSignal?: VoiceSignalSender;
  onStateChange?: (state: VoiceChatState) => void;
}

export interface VoiceChatState {
  isConnected: boolean;
  isTalking: boolean;
  isMuted: boolean;
  mutedPeerIds: string[];
}

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

const SPEAKING_RMS_THRESHOLD = 0.025;
const METER_POLL_MS = 100;

export class VoiceChatManager {
  private readonly peers = new Map<string, RTCPeerConnection>();
  private readonly makingOffer = new Set<string>();
  private readonly pendingCandidates = new Map<string, RTCIceCandidateInit[]>();
  private readonly remoteStreams = new Map<string, MediaStream>();
  private readonly remoteAudioElements = new Map<string, HTMLAudioElement>();
  private readonly mutedPeers = new Set<string>();
  private readonly iceServers: RTCIceServer[];
  private readonly hasCustomIceServers: boolean;
  private readonly sendSignal: VoiceSignalSender;
  private readonly onStateChange?: (state: VoiceChatState) => void;

  private resolvedIceServers: RTCIceServer[] | null = null;
  private iceServersPromise: Promise<RTCIceServer[]> | null = null;
  private localStream: MediaStream | null = null;
  private meterCtx: AudioContext | null = null;
  private meterAnalyser: AnalyserNode | null = null;
  private meterData: Uint8Array<ArrayBuffer> | null = null;
  private meterTimer: ReturnType<typeof setInterval> | null = null;

  private isTalking = false;
  private isMuted = false;

  constructor(private readonly config: VoiceChatConfig = {}) {
    this.hasCustomIceServers = Boolean(config.iceServers && config.iceServers.length > 0);
    this.iceServers = this.hasCustomIceServers ? config.iceServers! : DEFAULT_ICE_SERVERS;
    this.sendSignal =
      config.sendSignal ??
      ((message: ClientMessage) => {
        const socket = getJamRoomSocket();
        if (socket.getStatus() === "connected") {
          socket.send(message);
        } else {
          console.warn(
            "[VoiceChat] Cannot send signal; socket status:",
            socket.getStatus(),
            message.type,
          );
        }
      });
    this.onStateChange = config.onStateChange;
  }

  private getLocalUserId(): string | null {
    return useJamStore.getState().localUserId;
  }

  private isPolitePeer(remoteUserId: string): boolean {
    const localUserId = this.getLocalUserId();
    if (!localUserId || !remoteUserId) return false;
    return localUserId > remoteUserId;
  }

  private async sendOfferToPeer(peerUserId: string, pc: RTCPeerConnection): Promise<void> {
    if (this.makingOffer.has(peerUserId)) return;
    if (pc.signalingState !== "stable") {
      console.log("[VoiceChat] Skipping offer; signalingState not stable:", {
        peerUserId,
        signalingState: pc.signalingState,
      });
      return;
    }

    this.makingOffer.add(peerUserId);
    try {
      console.log("[VoiceChat] Creating offer for peer:", peerUserId);
      const offer = await pc.createOffer({ offerToReceiveAudio: true });
      if (pc.signalingState !== "stable") return;
      await pc.setLocalDescription(offer);
      if (pc.localDescription?.sdp) {
        console.log("[VoiceChat] Sending WEBRTC_OFFER to:", peerUserId);
        this.sendSignal({
          type: "WEBRTC_OFFER",
          targetUserId: peerUserId,
          sdp: pc.localDescription.sdp,
        });
      }
      this.emitStateChange();
    } catch (err) {
      console.warn("[VoiceChat] Failed creating/sending offer:", { peerUserId, err });
    } finally {
      this.makingOffer.delete(peerUserId);
    }
  }

  private startInboundAudioStatsLog(peerUserId: string, pc: RTCPeerConnection): void {
    let prevPackets = 0;
    let prevBytes = 0;

    const timer = setInterval(() => {
      if (pc.connectionState === "closed" || pc.connectionState === "failed") {
        clearInterval(timer);
        return;
      }

      void pc.getStats().then((report) => {
        report.forEach((stat) => {
          if (stat.type === "inbound-rtp" && stat.kind === "audio") {
            const packets = Number(stat.packetsReceived ?? 0);
            const bytes = Number(stat.bytesReceived ?? 0);
            if (packets !== prevPackets || bytes !== prevBytes) {
              console.log("[VoiceChat] Inbound audio RTP receiving:", {
                peerUserId,
                packetsReceived: packets,
                deltaPackets: packets - prevPackets,
                bytesReceived: bytes,
                deltaBytes: bytes - prevBytes,
              });
              prevPackets = packets;
              prevBytes = bytes;
            }
          }
        });
      });
    }, 1000);
  }

  private emitStateChange(): void {
    this.onStateChange?.(this.getState());
  }

  private emitVoiceState(isInVoice: boolean, isSpeaking: boolean): void {
    const nextSpeaking = isInVoice && !this.isMuted ? isSpeaking : false;
    console.log("[VoiceChat] emitVoiceState:", {
      isInVoice,
      isMuted: this.isMuted,
      isSpeaking: nextSpeaking,
    });
    this.sendSignal({
      type: "VOICE_STATE_UPDATE",
      isInVoice,
      isMuted: this.isMuted,
      isSpeaking: nextSpeaking,
    });
  }

  private async ensureLocalStream(): Promise<MediaStream | null> {
    if (this.localStream) {
      return this.localStream;
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      console.warn("[VoiceChat] navigator.mediaDevices.getUserMedia unavailable.");
      return null;
    }

    console.log("[VoiceChat] Requesting microphone stream via getUserMedia...");
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    for (const track of stream.getAudioTracks()) {
      track.enabled = false;
    }

    this.localStream = stream;
    console.log("[VoiceChat] Acquired local stream:", {
      streamId: stream.id,
      audioTracks: stream.getAudioTracks().map((t) => ({
        id: t.id,
        enabled: t.enabled,
        readyState: t.readyState,
      })),
      existingPeers: this.peers.size,
    });

    for (const [peerUserId, pc] of this.peers.entries()) {
      const existingSenders = pc.getSenders();
      for (const track of stream.getAudioTracks()) {
        const alreadySending = existingSenders.some((sender) => sender.track?.id === track.id);
        if (!alreadySending) {
          pc.addTrack(track, stream);
          console.log("[VoiceChat] Added local audio track to existing peer:", {
            peerUserId,
            trackId: track.id,
          });
        }
      }
    }

    return stream;
  }

  private startSpeakingMeter(stream: MediaStream): void {
    this.stopSpeakingMeter();
    if (typeof window === "undefined") return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const buffer = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      this.meterCtx = ctx;
      this.meterAnalyser = analyser;
      this.meterData = buffer;

      let lastSpeakingState = true;

      this.meterTimer = setInterval(() => {
        if (!this.isTalking || this.isMuted || !this.meterAnalyser || !this.meterData) {
          return;
        }
        this.meterAnalyser.getByteTimeDomainData(this.meterData);
        let sumSquares = 0;
        for (let i = 0; i < this.meterData.length; i += 1) {
          const sample = ((this.meterData[i] ?? 128) - 128) / 128;
          sumSquares += sample * sample;
        }
        const rms = Math.sqrt(sumSquares / this.meterData.length);
        const speakingNow = rms >= SPEAKING_RMS_THRESHOLD;
        if (speakingNow !== lastSpeakingState) {
          lastSpeakingState = speakingNow;
          console.log("[VoiceChat] Speaking RMS transition:", {
            rms: Number(rms.toFixed(4)),
            speakingNow,
          });
          this.emitVoiceState(true, speakingNow);
        }
      }, METER_POLL_MS);
    } catch (err) {
      console.warn("[VoiceChat] Failed to start speaking meter:", err);
    }
  }

  private stopSpeakingMeter(): void {
    if (this.meterTimer !== null) {
      clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    this.meterAnalyser = null;
    this.meterData = null;
    if (this.meterCtx) {
      void this.meterCtx.close().catch(() => { });
      this.meterCtx = null;
    }
  }

  async resolveIceServers(): Promise<RTCIceServer[]> {
    if (this.hasCustomIceServers) {
      return this.iceServers;
    }
    if (this.resolvedIceServers) {
      return this.resolvedIceServers;
    }
    if (this.iceServersPromise) {
      return this.iceServersPromise;
    }
    if (typeof fetch !== "function") {
      return this.iceServers;
    }

    this.iceServersPromise = (async () => {
      try {
        const res = await fetch("/api/turn-credentials", {
          method: "POST",
          cache: "no-store",
        });
        if (!res.ok) {
          console.warn(
            "[VoiceChat] /api/turn-credentials returned non-OK status; using fallback STUN:",
            res.status,
          );
          return this.iceServers;
        }
        const data = (await res.json()) as { iceServers?: RTCIceServer[] };
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          this.resolvedIceServers = data.iceServers;
          return data.iceServers;
        }
        return this.iceServers;
      } catch (err) {
        console.warn("[VoiceChat] Failed to fetch TURN credentials; using fallback STUN:", err);
        return this.iceServers;
      } finally {
        this.iceServersPromise = null;
      }
    })();

    return this.iceServersPromise;
  }

  private async getOrCreatePeerConnection(peerUserId: string): Promise<RTCPeerConnection> {
    const existing = this.peers.get(peerUserId);
    if (existing) {
      return existing;
    }

    const iceServers = await this.resolveIceServers();
    const existingAfterResolve = this.peers.get(peerUserId);
    if (existingAfterResolve) {
      return existingAfterResolve;
    }

    console.log("[VoiceChat] Creating RTCPeerConnection for peer:", peerUserId);
    const pc = new RTCPeerConnection({ iceServers });

    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onnegotiationneeded = () => {
      console.log("[VoiceChat] onnegotiationneeded fired for peer:", {
        peerUserId,
        signalingState: pc.signalingState,
      });
      void this.sendOfferToPeer(peerUserId, pc);
    };

    pc.onicecandidate = (event) => {
      if (!event.candidate) {
        console.log("[VoiceChat] ICE gathering complete for peer:", peerUserId);
        return;
      }
      console.log("[VoiceChat] Sending ICE candidate to peer:", {
        targetUserId: peerUserId,
        type: event.candidate.type,
        sdpMid: event.candidate.sdpMid,
      });
      this.sendSignal({
        type: "WEBRTC_ICE_CANDIDATE",
        targetUserId: peerUserId,
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
      });
    };

    pc.oniceconnectionstatechange = () => {
      console.log("[VoiceChat] ICE connection state changed:", {
        peerUserId,
        iceConnectionState: pc.iceConnectionState,
        iceGatheringState: pc.iceGatheringState,
      });
    };

    pc.onsignalingstatechange = () => {
      console.log("[VoiceChat] Signaling state changed:", {
        peerUserId,
        signalingState: pc.signalingState,
      });
    };

    pc.ontrack = (event) => {
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      console.log("[VoiceChat] Received remote track:", {
        peerUserId,
        kind: event.track.kind,
        trackId: event.track.id,
        readyState: event.track.readyState,
        muted: event.track.muted,
        streamId: stream.id,
      });

      event.track.onunmute = () => {
        console.log("[VoiceChat] Remote track unmuted (audio frames arriving):", {
          peerUserId,
          trackId: event.track.id,
        });
      };
      event.track.onmute = () => {
        console.log("[VoiceChat] Remote track muted:", {
          peerUserId,
          trackId: event.track.id,
        });
      };

      this.remoteStreams.set(peerUserId, stream);
      this.attachRemoteAudio(peerUserId, stream);
      this.startInboundAudioStatsLog(peerUserId, pc);
      this.emitStateChange();
    };

    pc.onconnectionstatechange = () => {
      console.log("[VoiceChat] Peer connection state changed:", {
        peerUserId,
        connectionState: pc.connectionState,
      });
      if (
        pc.connectionState === "failed" ||
        pc.connectionState === "closed" ||
        pc.connectionState === "disconnected"
      ) {
        if (pc.connectionState === "closed") {
          this.cleanupPeer(peerUserId);
        }
        this.emitStateChange();
      }
    };

    this.peers.set(peerUserId, pc);
    return pc;
  }

  private attachRemoteAudio(peerUserId: string, stream: MediaStream): void {
    if (typeof document === "undefined") return;

    let audioEl = this.remoteAudioElements.get(peerUserId);
    if (!audioEl) {
      audioEl = document.createElement("audio");
      audioEl.autoplay = true;
      audioEl.setAttribute("playsinline", "true");
      this.remoteAudioElements.set(peerUserId, audioEl);
    }

    audioEl.srcObject = stream;
    audioEl.muted = this.mutedPeers.has(peerUserId);
    void audioEl.play().then(
      () => {
        console.log("[VoiceChat] Remote audio playback started for peer:", {
          peerUserId,
          muted: audioEl?.muted,
        });
      },
      (err) => {
        console.warn("[VoiceChat] Remote audio play() rejected (mobile autoplay/gesture policy?):", {
          peerUserId,
          name: err instanceof Error ? err.name : undefined,
          message: err instanceof Error ? err.message : String(err),
          err,
        });
      },
    );
  }

  unlockRemoteAudio(): void {
    for (const [peerUserId, audioEl] of this.remoteAudioElements.entries()) {
      if (!audioEl.paused) continue;
      void audioEl.play().then(
        () => {
          console.log("[VoiceChat] Unlocked remote audio playback for peer:", { peerUserId });
        },
        (err) => {
          console.warn("[VoiceChat] Remote audio unlock play() rejected:", {
            peerUserId,
            name: err instanceof Error ? err.name : undefined,
            message: err instanceof Error ? err.message : String(err),
            err,
          });
        },
      );
    }
  }

  private cleanupPeer(peerUserId: string): void {
    console.log("[VoiceChat] Cleaning up peer:", peerUserId);
    this.makingOffer.delete(peerUserId);
    const pc = this.peers.get(peerUserId);
    if (pc) {
      pc.onnegotiationneeded = null;
      pc.onicecandidate = null;
      pc.oniceconnectionstatechange = null;
      pc.onsignalingstatechange = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      this.peers.delete(peerUserId);
    }
    this.pendingCandidates.delete(peerUserId);
    this.remoteStreams.delete(peerUserId);

    const audioEl = this.remoteAudioElements.get(peerUserId);
    if (audioEl) {
      audioEl.pause();
      audioEl.srcObject = null;
      this.remoteAudioElements.delete(peerUserId);
    }
  }

  private async flushQueuedCandidates(peerUserId: string, pc: RTCPeerConnection): Promise<void> {
    if (!pc.remoteDescription) return;
    const queued = this.pendingCandidates.get(peerUserId);
    if (!queued || queued.length === 0) return;

    console.log("[VoiceChat] Flushing queued ICE candidates:", {
      peerUserId,
      count: queued.length,
    });
    this.pendingCandidates.delete(peerUserId);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn("[VoiceChat] Failed to add queued ICE candidate:", { peerUserId, err });
      }
    }
  }

  async connectToPeer(peerUserId: string): Promise<void> {
    if (!peerUserId) return;
    console.log("[VoiceChat] connectToPeer initiating connection with:", peerUserId);
    const pc = await this.getOrCreatePeerConnection(peerUserId);
    await this.sendOfferToPeer(peerUserId, pc);
  }

  async startPushToTalk(): Promise<void> {
    if (this.isTalking) return;

    console.log("[VoiceChat] startPushToTalk requested. isMuted:", this.isMuted);
    this.unlockRemoteAudio();
    const stream = await this.ensureLocalStream();
    if (stream) {
      for (const track of stream.getAudioTracks()) {
        track.enabled = !this.isMuted;
      }
      if (!this.isMuted) {
        this.startSpeakingMeter(stream);
      }
    }

    this.isTalking = true;
    this.emitVoiceState(true, !this.isMuted);
    this.emitStateChange();
  }

  stopPushToTalk(): void {
    if (!this.isTalking) return;

    console.log("[VoiceChat] stopPushToTalk");
    this.isTalking = false;
    this.stopSpeakingMeter();

    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = false;
      }
    }

    this.emitVoiceState(true, false);
    this.emitStateChange();
  }

  togglePeerMute(peerUserId: string): boolean {
    let isNowMuted: boolean;
    if (this.mutedPeers.has(peerUserId)) {
      this.mutedPeers.delete(peerUserId);
      isNowMuted = false;
    } else {
      this.mutedPeers.add(peerUserId);
      isNowMuted = true;
    }

    const audioEl = this.remoteAudioElements.get(peerUserId);
    if (audioEl) {
      audioEl.muted = isNowMuted;
    }

    console.log("[VoiceChat] Toggled remote peer mute:", { peerUserId, isNowMuted });
    this.emitStateChange();
    return isNowMuted;
  }

  async handleSignalingMessage(message: ServerMessage): Promise<void> {
    switch (message.type) {
      case "WEBRTC_OFFER": {
        console.log("[VoiceChat] Received WEBRTC_OFFER from:", message.fromUserId);
        const pc = await this.getOrCreatePeerConnection(message.fromUserId);
        const polite = this.isPolitePeer(message.fromUserId);
        const offerCollision = this.makingOffer.has(message.fromUserId) || pc.signalingState !== "stable";

        if (offerCollision && !polite) {
          console.warn("[VoiceChat] Ignoring colliding WEBRTC_OFFER (impolite peer):", {
            fromUserId: message.fromUserId,
            signalingState: pc.signalingState,
          });
          return;
        }

        if (offerCollision && polite) {
          console.log("[VoiceChat] Rolling back local offer for incoming WEBRTC_OFFER (polite peer):", {
            fromUserId: message.fromUserId,
          });
          await pc.setLocalDescription({ type: "rollback" });
        }

        await pc.setRemoteDescription({ type: "offer", sdp: message.sdp });
        await this.flushQueuedCandidates(message.fromUserId, pc);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (pc.localDescription?.sdp) {
          console.log("[VoiceChat] Sending WEBRTC_ANSWER to:", message.fromUserId);
          this.sendSignal({
            type: "WEBRTC_ANSWER",
            targetUserId: message.fromUserId,
            sdp: pc.localDescription.sdp,
          });
        }
        this.emitStateChange();
        break;
      }

      case "WEBRTC_ANSWER": {
        console.log("[VoiceChat] Received WEBRTC_ANSWER from:", message.fromUserId);
        const pc = this.peers.get(message.fromUserId);
        if (!pc) {
          console.warn("[VoiceChat] No RTCPeerConnection found for WEBRTC_ANSWER from:", message.fromUserId);
          return;
        }
        if (pc.signalingState !== "have-local-offer") {
          console.warn("[VoiceChat] Ignoring WEBRTC_ANSWER in unexpected signalingState:", {
            fromUserId: message.fromUserId,
            signalingState: pc.signalingState,
          });
          return;
        }
        await pc.setRemoteDescription({ type: "answer", sdp: message.sdp });
        await this.flushQueuedCandidates(message.fromUserId, pc);
        this.emitStateChange();
        break;
      }

      case "WEBRTC_ICE_CANDIDATE": {
        const candidateInit: RTCIceCandidateInit = {
          candidate: message.candidate,
          sdpMid: message.sdpMid ?? undefined,
          sdpMLineIndex: message.sdpMLineIndex ?? undefined,
        };
        const pc = await this.getOrCreatePeerConnection(message.fromUserId);
        if (!pc.remoteDescription) {
          const queue = this.pendingCandidates.get(message.fromUserId) ?? [];
          queue.push(candidateInit);
          this.pendingCandidates.set(message.fromUserId, queue);
          console.log("[VoiceChat] Queued ICE candidate (waiting for remoteDescription):", {
            fromUserId: message.fromUserId,
            queuedCount: queue.length,
          });
          return;
        }
        await pc.addIceCandidate(new RTCIceCandidate(candidateInit));
        break;
      }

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
    console.log("[VoiceChat] destroy() called");
    this.stopSpeakingMeter();

    for (const peerUserId of Array.from(this.peers.keys())) {
      this.cleanupPeer(peerUserId);
    }
    this.mutedPeers.clear();

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        track.stop();
      }
      this.localStream = null;
    }

    const wasTalking = this.isTalking;
    this.isTalking = false;
    this.isMuted = false;

    if (wasTalking) {
      this.emitVoiceState(false, false);
    }

    this.emitStateChange();
  }
}

let sharedVoiceManager: VoiceChatManager | null = null;
let unsubscribeSharedSocket: (() => void) | null = null;

export function getVoiceChatManager(): VoiceChatManager {
  if (!sharedVoiceManager) {
    sharedVoiceManager = new VoiceChatManager();
    const socket = getJamRoomSocket();
    unsubscribeSharedSocket?.();
    unsubscribeSharedSocket = socket.subscribe((msg: ServerMessage) => {
      if (
        msg.type === "WEBRTC_OFFER" ||
        msg.type === "WEBRTC_ANSWER" ||
        msg.type === "WEBRTC_ICE_CANDIDATE"
      ) {
        void sharedVoiceManager?.handleSignalingMessage(msg);
      }
    });
  }
  return sharedVoiceManager;
}

export function useVoiceChat(): VoiceChatState {
  const manager = getVoiceChatManager();
  const [voiceState] = useState<VoiceChatState>(() => manager.getState());
  return voiceState;
}