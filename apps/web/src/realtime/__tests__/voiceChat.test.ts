import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientMessage } from "@prismdaw/shared";
import { DEFAULT_ICE_SERVERS, VoiceChatManager } from "../voiceChat";

class MockMediaStreamTrack {
  readonly kind = "audio";
  readonly id: string;
  enabled = true;
  readyState: MediaStreamTrackState = "live";
  stopped = false;

  constructor(id = "track-audio-1") {
    this.id = id;
  }

  stop(): void {
    this.stopped = true;
    this.readyState = "ended";
  }
}

class MockMediaStream {
  readonly id = "stream-local-1";
  private readonly tracks: MockMediaStreamTrack[];

  constructor(tracks: MockMediaStreamTrack[] = [new MockMediaStreamTrack()]) {
    this.tracks = tracks;
  }

  getAudioTracks(): MockMediaStreamTrack[] {
    return this.tracks;
  }

  getTracks(): MockMediaStreamTrack[] {
    return this.tracks;
  }
}

class MockRTCPeerConnection {
  readonly rtcConfig?: RTCConfiguration;
  signalingState: RTCSignalingState = "stable";
  connectionState: RTCPeerConnectionState = "new";
  iceConnectionState: RTCIceConnectionState = "new";
  iceGatheringState: RTCIceGatheringState = "new";
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;

  constructor(config?: RTCConfiguration) {
    this.rtcConfig = config;
  }

  onnegotiationneeded: (() => void) | null = null;
  onicecandidate: ((event: { candidate: RTCIceCandidateInit | null }) => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  onsignalingstatechange: (() => void) | null = null;
  ontrack: ((event: unknown) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;

  readonly senders: Array<{ track: MockMediaStreamTrack | null }> = [];
  readonly addedIceCandidates: RTCIceCandidateInit[] = [];
  closed = false;

  addTrack(track: MockMediaStreamTrack): void {
    this.senders.push({ track });
  }

  getSenders(): Array<{ track: MockMediaStreamTrack | null }> {
    return this.senders;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: "offer", sdp: "v=0\r\nmock-offer-sdp" };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: "answer", sdp: "v=0\r\nmock-answer-sdp" };
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    if (desc.type === "rollback") {
      this.localDescription = null;
      this.signalingState = "stable";
      return;
    }
    this.localDescription = desc;
    this.signalingState = desc.type === "offer" ? "have-local-offer" : "stable";
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc;
    this.signalingState = desc.type === "offer" ? "have-remote-offer" : "stable";
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    this.addedIceCandidates.push(candidate);
  }

  close(): void {
    this.closed = true;
    this.connectionState = "closed";
  }
}

class MockRTCIceCandidate {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;

  constructor(init: RTCIceCandidateInit) {
    this.candidate = init.candidate;
    this.sdpMid = init.sdpMid;
    this.sdpMLineIndex = init.sdpMLineIndex;
  }
}

describe("VoiceChatManager WebRTC Push-to-Talk (Phase 5)", () => {
  const originalNavigator = globalThis.navigator;
  const originalWindow = globalThis.window;
  const originalRTCPeerConnection = globalThis.RTCPeerConnection;
  const originalRTCIceCandidate = globalThis.RTCIceCandidate;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    globalThis.RTCPeerConnection =
      MockRTCPeerConnection as unknown as typeof RTCPeerConnection;
    globalThis.RTCIceCandidate =
      MockRTCIceCandidate as unknown as typeof RTCIceCandidate;
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(globalThis, "navigator", {
      value: originalNavigator,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "window", {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    globalThis.RTCPeerConnection = originalRTCPeerConnection;
    globalThis.RTCIceCandidate = originalRTCIceCandidate;
    globalThis.fetch = originalFetch;
  });

  function mockGetUserMedia(stream: MockMediaStream): ReturnType<typeof vi.fn> {
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    Object.defineProperty(globalThis, "navigator", {
      value: {
        mediaDevices: { getUserMedia },
      },
      configurable: true,
      writable: true,
    });
    return getUserMedia;
  }

  it("initializes disconnected and toggles per-peer mute state", () => {
    const manager = new VoiceChatManager();
    expect(manager.getState().isConnected).toBe(false);
    expect(manager.togglePeerMute("usr-peer-1")).toBe(true);
    expect(manager.getState().mutedPeerIds).toContain("usr-peer-1");
    expect(manager.togglePeerMute("usr-peer-1")).toBe(false);
    manager.destroy();
  });

  it("acquires microphone stream via getUserMedia and enables outbound track in startPushToTalk", async () => {
    const track = new MockMediaStreamTrack("mic-track-1");
    const stream = new MockMediaStream([track]);
    const getUserMedia = mockGetUserMedia(stream);
    const sentSignals: ClientMessage[] = [];

    const manager = new VoiceChatManager({
      sendSignal: (msg) => sentSignals.push(msg),
    });

    await manager.startPushToTalk();

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(track.enabled).toBe(true);
    expect(manager.getState().isTalking).toBe(true);
    expect(sentSignals).toContainEqual({
      type: "VOICE_STATE_UPDATE",
      isInVoice: true,
      isMuted: false,
      isSpeaking: true,
    });

    manager.destroy();
  });

  it("mutes outbound microphone track without closing peer connections in stopPushToTalk", async () => {
    const track = new MockMediaStreamTrack("mic-track-2");
    const stream = new MockMediaStream([track]);
    mockGetUserMedia(stream);
    const sentSignals: ClientMessage[] = [];

    const manager = new VoiceChatManager({
      sendSignal: (msg) => sentSignals.push(msg),
    });

    await manager.connectToPeer("usr-peer-2");
    const pc = manager.getPeerConnection("usr-peer-2") as unknown as MockRTCPeerConnection;
    expect(pc).toBeDefined();

    await manager.startPushToTalk();
    expect(track.enabled).toBe(true);

    manager.stopPushToTalk();

    expect(track.enabled).toBe(false);
    expect(track.stopped).toBe(false);
    expect(manager.getState().isTalking).toBe(false);
    expect(manager.getState().isConnected).toBe(true);
    expect(pc.closed).toBe(false);
    expect(sentSignals.at(-1)).toEqual({
      type: "VOICE_STATE_UPDATE",
      isInVoice: true,
      isMuted: false,
      isSpeaking: false,
    });

    manager.destroy();
  });

  it("negotiates RTCPeerConnection SDP offer/answer and ICE candidates via JamRoomSocket", async () => {
    const sentA: ClientMessage[] = [];
    const sentB: ClientMessage[] = [];

    const managerA = new VoiceChatManager({ sendSignal: (msg) => sentA.push(msg) });
    const managerB = new VoiceChatManager({ sendSignal: (msg) => sentB.push(msg) });

    // 1. Peer A creates and sends WEBRTC_OFFER
    await managerA.connectToPeer("usr-b");
    const offerMsg = sentA.find((m) => m.type === "WEBRTC_OFFER");
    expect(offerMsg).toEqual({
      type: "WEBRTC_OFFER",
      targetUserId: "usr-b",
      sdp: "v=0\r\nmock-offer-sdp",
    });

    // 2. Peer B queues an early ICE candidate before receiving the offer
    await managerB.handleSignalingMessage({
      type: "WEBRTC_ICE_CANDIDATE",
      fromUserId: "usr-a",
      candidate: "candidate:1 1 UDP 2122252543 192.168.1.10 50000 typ host",
      sdpMid: "0",
      sdpMLineIndex: 0,
    });

    const pcB = managerB.getPeerConnection("usr-a") as unknown as MockRTCPeerConnection;
    expect(pcB.addedIceCandidates).toHaveLength(0);

    // 3. Peer B handles WEBRTC_OFFER -> flushes queued ICE candidate and sends WEBRTC_ANSWER
    await managerB.handleSignalingMessage({
      type: "WEBRTC_OFFER",
      fromUserId: "usr-a",
      sdp: "v=0\r\nmock-offer-sdp",
    });

    expect(pcB.addedIceCandidates).toHaveLength(1);
    const answerMsg = sentB.find((m) => m.type === "WEBRTC_ANSWER");
    expect(answerMsg).toEqual({
      type: "WEBRTC_ANSWER",
      targetUserId: "usr-a",
      sdp: "v=0\r\nmock-answer-sdp",
    });

    // 4. Peer A handles WEBRTC_ANSWER -> signalingState returns to stable
    await managerA.handleSignalingMessage({
      type: "WEBRTC_ANSWER",
      fromUserId: "usr-b",
      sdp: "v=0\r\nmock-answer-sdp",
    });

    const pcA = managerA.getPeerConnection("usr-b") as unknown as MockRTCPeerConnection;
    expect(pcA.signalingState).toBe("stable");
    expect(pcB.signalingState).toBe("stable");

    // 5. Local ICE candidate event on Peer A emits WEBRTC_ICE_CANDIDATE
    pcA.onicecandidate?.({
      candidate: {
        candidate: "candidate:2 1 UDP 2122252543 192.168.1.11 50001 typ host",
        sdpMid: "0",
        sdpMLineIndex: 0,
      },
    });
    expect(sentA).toContainEqual({
      type: "WEBRTC_ICE_CANDIDATE",
      targetUserId: "usr-b",
      candidate: "candidate:2 1 UDP 2122252543 192.168.1.11 50001 typ host",
      sdpMid: "0",
      sdpMLineIndex: 0,
    });

    managerA.destroy();
    managerB.destroy();
  });

  it("detects speaking energy threshold and emits VOICE_STATE_UPDATE", async () => {
    vi.useFakeTimers();

    const track = new MockMediaStreamTrack("mic-meter-1");
    const stream = new MockMediaStream([track]);
    mockGetUserMedia(stream);

    // Toggle between silence (128 => RMS 0.0) and loud speech (200 => RMS ~0.5625)
    let currentSampleByte = 128;

    class MockAudioContext {
      createMediaStreamSource() {
        return { connect: vi.fn() };
      }
      createAnalyser() {
        return {
          fftSize: 256,
          frequencyBinCount: 128,
          getByteTimeDomainData(buffer: Uint8Array) {
            buffer.fill(currentSampleByte);
          },
        };
      }
      async close() { }
    }

    Object.defineProperty(globalThis, "window", {
      value: { AudioContext: MockAudioContext },
      configurable: true,
      writable: true,
    });

    const sentSignals: ClientMessage[] = [];
    const manager = new VoiceChatManager({
      sendSignal: (msg) => sentSignals.push(msg),
    });

    await manager.startPushToTalk();
    // Initial emit on startPushToTalk assumes speaking=true
    expect(sentSignals.at(-1)).toEqual({
      type: "VOICE_STATE_UPDATE",
      isInVoice: true,
      isMuted: false,
      isSpeaking: true,
    });

    // Advance 100ms with silence -> drops below SPEAKING_RMS_THRESHOLD (0.025)
    currentSampleByte = 128;
    vi.advanceTimersByTime(100);
    expect(sentSignals.at(-1)).toEqual({
      type: "VOICE_STATE_UPDATE",
      isInVoice: true,
      isMuted: false,
      isSpeaking: false,
    });

    // Advance 100ms with active speech -> rises above threshold
    currentSampleByte = 200;
    vi.advanceTimersByTime(100);
    expect(sentSignals.at(-1)).toEqual({
      type: "VOICE_STATE_UPDATE",
      isInVoice: true,
      isMuted: false,
      isSpeaking: true,
    });

    manager.destroy();
  });

  it("fetches /api/turn-credentials once per session and passes dynamic iceServers to RTCPeerConnection", async () => {
    const turnServers: RTCIceServer[] = [
      {
        urls: ["turn:turn.cloudflare.com:3478?transport=udp"],
        username: "u-turn",
        credential: "p-turn",
      },
    ];
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ iceServers: turnServers }),
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const manager = new VoiceChatManager({ sendSignal: vi.fn() });
    await manager.connectToPeer("usr-peer-a");
    await manager.connectToPeer("usr-peer-b");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith("/api/turn-credentials", {
      method: "POST",
      cache: "no-store",
    });

    const pcA = manager.getPeerConnection("usr-peer-a") as unknown as MockRTCPeerConnection;
    const pcB = manager.getPeerConnection("usr-peer-b") as unknown as MockRTCPeerConnection;
    expect(pcA.rtcConfig?.iceServers).toEqual(turnServers);
    expect(pcB.rtcConfig?.iceServers).toEqual(turnServers);

    manager.destroy();
  });

  it("uses injected custom iceServers without fetching and falls back to DEFAULT_ICE_SERVERS on fetch failure", async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error("network offline"));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const customServers: RTCIceServer[] = [{ urls: "stun:custom.example.org:3478" }];
    const customManager = new VoiceChatManager({
      iceServers: customServers,
      sendSignal: vi.fn(),
    });
    await customManager.connectToPeer("usr-custom");
    const customPc = customManager.getPeerConnection(
      "usr-custom",
    ) as unknown as MockRTCPeerConnection;
    expect(customPc.rtcConfig?.iceServers).toEqual(customServers);
    expect(fetchSpy).not.toHaveBeenCalled();
    customManager.destroy();

    const fallbackManager = new VoiceChatManager({ sendSignal: vi.fn() });
    await fallbackManager.connectToPeer("usr-fallback");
    const fallbackPc = fallbackManager.getPeerConnection(
      "usr-fallback",
    ) as unknown as MockRTCPeerConnection;
    expect(fallbackPc.rtcConfig?.iceServers).toEqual(DEFAULT_ICE_SERVERS);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fallbackManager.destroy();
  });
});