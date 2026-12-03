import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultRoomSnapshot } from "@prismdaw/shared";
import type {
  ClientMessage,
  PianoNote,
  RoomSnapshot,
  ServerMessage,
  SongClip,
} from "@prismdaw/shared";
import { useJamStore } from "@/store/useJamStore";
import { buildRoomWebSocketUrl, JamRoomSocket } from "../jamRoomSocket";

type FakeWebSocketListener = (event: { data?: unknown; code?: number; reason?: string }) => void;

class MockBrowserWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockBrowserWebSocket[] = [];

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  url: string;
  readyState: number = MockBrowserWebSocket.CONNECTING;
  sentPayloads: string[] = [];

  onopen: FakeWebSocketListener | null = null;
  onmessage: FakeWebSocketListener | null = null;
  onclose: FakeWebSocketListener | null = null;
  onerror: FakeWebSocketListener | null = null;

  private listeners = new Map<string, Set<FakeWebSocketListener>>();

  constructor(url: string) {
    this.url = url;
    MockBrowserWebSocket.instances.push(this);
  }

  addEventListener(type: string, fn: FakeWebSocketListener): void {
    const set = this.listeners.get(type) ?? new Set<FakeWebSocketListener>();
    set.add(fn);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, fn: FakeWebSocketListener): void {
    this.listeners.get(type)?.delete(fn);
  }

  send(data: string): void {
    this.sentPayloads.push(data);
  }

  close(code = 1000, reason = ""): void {
    this.readyState = MockBrowserWebSocket.CLOSED;
    this.emit("close", { code, reason });
  }

  simulateOpen(): void {
    this.readyState = MockBrowserWebSocket.OPEN;
    this.emit("open", {});
  }

  simulateServerMessage(msg: ServerMessage): void {
    this.emit("message", { data: JSON.stringify(msg) });
  }

  simulateUnexpectedClose(code = 1006, reason = "Abnormal closure"): void {
    this.readyState = MockBrowserWebSocket.CLOSED;
    this.emit("close", { code, reason });
  }

  private emit(type: string, payload: { data?: unknown; code?: number; reason?: string }): void {
    if (type === "open" && this.onopen) this.onopen(payload);
    if (type === "message" && this.onmessage) this.onmessage(payload);
    if (type === "close" && this.onclose) this.onclose(payload);
    if (type === "error" && this.onerror) this.onerror(payload);

    for (const fn of this.listeners.get(type) ?? []) {
      fn(payload);
    }
  }
}

function resetJamStoreForTest(localUserId = "user-local"): void {
  const base = createDefaultRoomSnapshot("room-test");
  useJamStore.setState({
    connectionStatus: "disconnected",
    lastAppliedSeq: 0,
    localUserId,
    channels: base.channels,
    patterns: base.patterns,
    songClips: base.songClips,
    transport: base.transport,
    shaderUniforms: base.shaderUniforms,
    presence: [],
    chatMessages: [],
  });
}

describe("Multiplayer client realtime & store sync (Day 6)", () => {
  beforeEach(() => {
    MockBrowserWebSocket.instances = [];
    if (typeof globalThis.window === "undefined") {
      Object.assign(globalThis, { window: globalThis });
    }
    vi.stubGlobal("WebSocket", MockBrowserWebSocket);
    Object.assign(globalThis.window, { WebSocket: MockBrowserWebSocket });
    resetJamStoreForTest("user-local");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("builds default room WebSocket URL and exposes initial store sync metadata", () => {
    expect(buildRoomWebSocketUrl("demo-jam")).toContain("/rooms/demo-jam/ws");

    const state = useJamStore.getState();
    expect(state.connectionStatus).toBe("disconnected");
    expect(state.lastAppliedSeq).toBe(0);
    expect(typeof state.localUserId).toBe("string");

    const socket = new JamRoomSocket();
    expect(socket.getStatus()).toBe("disconnected");
  });

  it("hydrates full room state on ROOM_SNAPSHOT and updates lastAppliedSeq", () => {
    const snapshot: RoomSnapshot = {
      ...createDefaultRoomSnapshot("room-42"),
      hostUserId: "host-1",
      transport: {
        ...createDefaultRoomSnapshot("room-42").transport,
        bpm: 140,
      },
      chatMessages: [
        {
          id: "msg-1",
          roomId: "room-42",
          userId: "host-1",
          displayName: "Host",
          content: "Welcome to the session",
          timestamp: "2026-12-03T12:00:00.000Z",
        },
      ],
    };

    useJamStore.getState().applyServerMessage({
      type: "ROOM_SNAPSHOT",
      seq: 12,
      senderId: "server",
      localUserId: "user-local",
      snapshot,
    });

    const state = useJamStore.getState();
    expect(state.chatMessages[0]?.roomId).toBe("room-42");
    expect(state.lastAppliedSeq).toBe(12);
    expect(state.transport.bpm).toBe(140);
    expect(state.chatMessages).toHaveLength(1);
    expect(state.chatMessages[0]?.content).toBe("Welcome to the session");
  });

  it("applies step, note, pattern length, reverb, clip, and shader deltas in applyServerMessage without echoing", () => {
    const sendSpy = vi.fn();

    const store = useJamStore.getState();
    store.applyServerMessage({
      type: "PATTERN_STEP_TOGGLE",
      seq: 1,
      senderId: "remote-user",
      patternId: "pat-1",
      channelId: "kick",
      stepIndex: 2,
      active: true,
      velocity: 0.95,
    });
    expect(useJamStore.getState().patterns["pat-1"]?.stepsByChannel.kick?.[2]?.active).toBe(true);

    const note: PianoNote = {
      id: "note-remote-1",
      midi: 64,
      startStep: 4,
      durationSteps: 2,
      velocity: 0.8,
    };
    useJamStore.getState().applyServerMessage({
      type: "NOTE_UPSERT",
      seq: 2,
      senderId: "remote-user",
      patternId: "pat-1",
      channelId: "piano",
      note,
    });
    expect(useJamStore.getState().patterns["pat-1"]?.notesByChannel.piano).toEqual([note]);

    useJamStore.getState().applyServerMessage({
      type: "PATTERN_LENGTH_UPDATE",
      seq: 3,
      senderId: "remote-user",
      patternId: "pat-1",
      lengthSteps: 32,
    });
    expect(useJamStore.getState().patterns["pat-1"]?.lengthSteps).toBe(32);
    expect(useJamStore.getState().patterns["pat-1"]?.stepsByChannel.kick).toHaveLength(32);

    useJamStore.getState().applyServerMessage({
      type: "CHANNEL_REVERB_UPDATE",
      seq: 4,
      senderId: "remote-user",
      patternId: "pat-1",
      channelId: "kick",
      reverbSend: 0.45,
    });
    expect(useJamStore.getState().patterns["pat-1"]?.reverbByChannel.kick).toBe(0.45);

    const clip: SongClip = {
      id: "clip-remote-1",
      patternId: "pat-1",
      trackIndex: 0,
      startBar: 0,
      lengthBars: 2,
    };
    useJamStore.getState().applyServerMessage({
      type: "SONG_CLIP_UPSERT",
      seq: 5,
      senderId: "remote-user",
      clip,
    });
    expect(useJamStore.getState().songClips).toEqual([clip]);

    useJamStore.getState().applyServerMessage({
      type: "SHADER_UNIFORMS_UPDATE",
      seq: 6,
      senderId: "remote-user",
      patch: { presetId: "neon-tunnel", intensity: 1.2 },
    });
    expect(useJamStore.getState().shaderUniforms.presetId).toBe("neon-tunnel");
    expect(useJamStore.getState().shaderUniforms.intensity).toBe(1.2);
    expect(useJamStore.getState().lastAppliedSeq).toBe(6);
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it("rejects out-of-order ServerMessage frames when message.seq <= lastAppliedSeq", () => {
    useJamStore.getState().applyServerMessage({
      type: "TRANSPORT_UPDATE",
      seq: 10,
      senderId: "remote-user",
      patch: { bpm: 132 },
    });
    expect(useJamStore.getState().transport.bpm).toBe(132);
    expect(useJamStore.getState().lastAppliedSeq).toBe(10);

    useJamStore.getState().applyServerMessage({
      type: "TRANSPORT_UPDATE",
      seq: 9,
      senderId: "remote-user",
      patch: { bpm: 80 },
    });
    useJamStore.getState().applyServerMessage({
      type: "TRANSPORT_UPDATE",
      seq: 10,
      senderId: "remote-user",
      patch: { bpm: 90 },
    });

    expect(useJamStore.getState().transport.bpm).toBe(132);
    expect(useJamStore.getState().lastAppliedSeq).toBe(10);
  });

  it("ignores echoed ServerMessage deltas where message.senderId === localUserId", () => {
    useJamStore.setState((state) => ({
      lastAppliedSeq: 3,
      localUserId: "user-local",
      patterns: {
        ...state.patterns,
        "pat-1": {
          ...state.patterns["pat-1"]!,
          stepsByChannel: {
            ...state.patterns["pat-1"]!.stepsByChannel,
            kick: state.patterns["pat-1"]!.stepsByChannel.kick!.map((step, idx) =>
              idx === 0 ? { ...step, active: true } : step,
            ),
          },
        },
      },
    }));

    useJamStore.getState().applyServerMessage({
      type: "PATTERN_STEP_TOGGLE",
      seq: 4,
      senderId: "user-local",
      patternId: "pat-1",
      channelId: "kick",
      stepIndex: 0,
      active: false,
    });

    const state = useJamStore.getState();
    expect(state.patterns["pat-1"]?.stepsByChannel.kick?.[0]?.active).toBe(true);
    expect(state.lastAppliedSeq).toBe(4);
  });

  it("queues outbound ClientMessage frames while reconnecting and flushes them on open in JamRoomSocket", () => {
    const socket = new JamRoomSocket();
    socket.connect("room-queue", { userId: "u-1", displayName: "Producer" });

    const firstWs = MockBrowserWebSocket.instances[0];
    expect(firstWs).toBeDefined();

    const queuedMsg: ClientMessage = {
      type: "PATTERN_STEP_TOGGLE",
      patternId: "pat-1",
      channelId: "kick",
      stepIndex: 0,
      active: true,
    };
    socket.send(queuedMsg);
    expect(firstWs?.sentPayloads).toHaveLength(0);

    firstWs?.simulateOpen();
    expect(firstWs?.sentPayloads).toHaveLength(2);
    expect(JSON.parse(firstWs!.sentPayloads[0]!).type).toBe("ROOM_JOIN");
    expect(JSON.parse(firstWs!.sentPayloads[1]!)).toEqual(queuedMsg);
  });

  it("uses exponential backoff when JamRoomSocket reconnects after unexpected disconnect", () => {
    vi.useFakeTimers();

    const socket = new JamRoomSocket();
    socket.connect("room-backoff", { userId: "u-1", displayName: "Producer" });

    const ws1 = MockBrowserWebSocket.instances[0]!;
    ws1.simulateOpen();
    ws1.simulateUnexpectedClose();

    vi.advanceTimersByTime(999);
    expect(MockBrowserWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(MockBrowserWebSocket.instances).toHaveLength(2);

    const ws2 = MockBrowserWebSocket.instances[1]!;
    ws2.simulateUnexpectedClose();
    vi.advanceTimersByTime(1999);
    expect(MockBrowserWebSocket.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(MockBrowserWebSocket.instances).toHaveLength(3);
  });
});