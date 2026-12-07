import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultRoomSnapshot } from "@prismdaw/shared";
import type { ClientMessage } from "@prismdaw/shared";
import { JamRoomSocket } from "@/realtime/jamRoomSocket";
import {
  clearRoomDraft,
  hasMusicalContent,
  loadRoomDraft,
  saveRoomDraft,
} from "@/realtime/roomDraftStorage";
import { useJamStore } from "@/store/useJamStore";

class MockHeartbeatWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockHeartbeatWebSocket[] = [];

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  url: string;
  readyState: number = MockHeartbeatWebSocket.CONNECTING;
  sentPayloads: string[] = [];

  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data?: unknown }) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockHeartbeatWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sentPayloads.push(data);
  }

  close(code = 1000, reason = ""): void {
    this.readyState = MockHeartbeatWebSocket.CLOSED;
    this.onclose?.({ code, reason });
  }

  simulateOpen(): void {
    this.readyState = MockHeartbeatWebSocket.OPEN;
    this.onopen?.({});
  }

  simulateMessage(data: string): void {
    this.onmessage?.({ data });
  }

  simulateUnexpectedClose(): void {
    this.readyState = MockHeartbeatWebSocket.CLOSED;
    this.onclose?.({ code: 1006, reason: "abnormal" });
  }
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe("idle session persistence & WebSocket heartbeat", () => {
  beforeEach(() => {
    MockHeartbeatWebSocket.instances = [];
    const localStorage = createMemoryStorage();
    vi.stubGlobal("window", {
      localStorage,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("WebSocket", MockHeartbeatWebSocket);

    const defaults = createDefaultRoomSnapshot("room-idle");
    useJamStore.setState({
      activeRoomId: null,
      songTitle: defaults.songTitle,
      channels: defaults.channels,
      patterns: defaults.patterns,
      songClips: defaults.songClips,
      transport: defaults.transport,
      shaderUniforms: defaults.shaderUniforms,
      presence: [],
      chatMessages: [],
      localUserId: "usr-local",
      lastAppliedSeq: 0,
      connectionStatus: "disconnected",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("sends periodic ping keepalives and closes zombie sockets if pong times out", () => {
    vi.useFakeTimers();

    const socket = new JamRoomSocket();
    socket.connect("room-heartbeat", { userId: "u-1", displayName: "Producer" });

    const ws1 = MockHeartbeatWebSocket.instances[0]!;
    ws1.simulateOpen();
    ws1.sentPayloads.length = 0;

    // 25s -> sends first ping
    vi.advanceTimersByTime(25_000);
    expect(ws1.sentPayloads).toEqual(["ping"]);

    // Pong arrives in time -> socket stays open
    ws1.simulateMessage("pong");
    vi.advanceTimersByTime(10_000);
    expect(ws1.readyState).toBe(MockHeartbeatWebSocket.OPEN);

    // Next ping after 15s more (total 25s since last ping) -> no pong -> closes after 10s
    vi.advanceTimersByTime(15_000);
    expect(ws1.sentPayloads).toEqual(["ping", "ping"]);
    vi.advanceTimersByTime(10_000);
    expect(ws1.readyState).toBe(MockHeartbeatWebSocket.CLOSED);

    // Reconnects after backoff
    vi.advanceTimersByTime(1_000);
    expect(MockHeartbeatWebSocket.instances).toHaveLength(2);

    socket.disconnect();
  });

  it("sends SYNC_REQUEST after flushing queued edits on reconnect", () => {
    vi.useFakeTimers();

    const socket = new JamRoomSocket();
    socket.connect("room-resync", { userId: "u-1", displayName: "Producer" });

    const ws1 = MockHeartbeatWebSocket.instances[0]!;
    ws1.simulateOpen();
    ws1.simulateUnexpectedClose();

    // User edits while reconnecting
    const queuedNote: ClientMessage = {
      type: "NOTE_UPSERT",
      patternId: "pat-1",
      channelId: "piano",
      note: {
        id: "note-offline-1",
        midi: 60,
        startStep: 0,
        durationSteps: 2,
        velocity: 0.85,
      },
    };
    socket.send(queuedNote);

    vi.advanceTimersByTime(1_000);
    const ws2 = MockHeartbeatWebSocket.instances[1]!;
    ws2.simulateOpen();

    const sentTypes = ws2.sentPayloads.map((raw) => (JSON.parse(raw) as ClientMessage).type);
    expect(sentTypes).toEqual(["ROOM_JOIN", "NOTE_UPSERT", "SYNC_REQUEST"]);

    socket.disconnect();
  });

  it("round-trips per-room localStorage drafts and detects musical content", () => {
    const empty = createDefaultRoomSnapshot("room-draft-1");
    expect(hasMusicalContent(empty)).toBe(false);

    empty.patterns["pat-1"]!.notesByChannel.piano = [
      { id: "n-1", midi: 64, startStep: 2, durationSteps: 2, velocity: 0.8 },
    ];
    expect(hasMusicalContent(empty)).toBe(true);

    saveRoomDraft("room-draft-1", {
      songTitle: "Midnight Groove",
      channels: empty.channels,
      patterns: empty.patterns,
      songClips: empty.songClips,
      transport: empty.transport,
      shaderUniforms: empty.shaderUniforms,
    });

    const loaded = loadRoomDraft("room-draft-1");
    expect(loaded).not.toBeNull();
    expect(loaded?.songTitle).toBe("Midnight Groove");
    expect(loaded?.patterns["pat-1"]?.notesByChannel.piano).toHaveLength(1);
    expect(loaded?.patterns["pat-1"]?.notesByChannel.piano?.[0]?.midi).toBe(64);

    clearRoomDraft("room-draft-1");
    expect(loadRoomDraft("room-draft-1")).toBeNull();
  });

  it("preserves local musical work when an empty ROOM_SNAPSHOT arrives for the same room, but resets for a different room", () => {
    useJamStore.setState({ activeRoomId: "room-same", localUserId: "usr-local" });
    useJamStore.getState().upsertPianoNote("pat-1", "piano", {
      id: "note-keep",
      midi: 67,
      startStep: 0,
      durationSteps: 2,
      velocity: 0.9,
    });

    const emptySameRoom = createDefaultRoomSnapshot("room-same");
    useJamStore.getState().applyServerMessage({
      type: "ROOM_SNAPSHOT",
      seq: 1,
      senderId: "server",
      localUserId: "usr-local",
      snapshot: emptySameRoom,
    });

    // Same room + empty server snapshot -> preserves local note
    expect(useJamStore.getState().patterns["pat-1"]?.notesByChannel.piano).toHaveLength(1);
    expect(useJamStore.getState().patterns["pat-1"]?.notesByChannel.piano?.[0]?.id).toBe(
      "note-keep",
    );

    // Different room + empty server snapshot -> cleanly switches to new room's empty state
    const emptyOtherRoom = createDefaultRoomSnapshot("room-other");
    useJamStore.getState().applyServerMessage({
      type: "ROOM_SNAPSHOT",
      seq: 2,
      senderId: "server",
      localUserId: "usr-local",
      snapshot: emptyOtherRoom,
    });

    expect(useJamStore.getState().activeRoomId).toBe("room-other");
    expect(useJamStore.getState().patterns["pat-1"]?.notesByChannel.piano).toEqual([]);
  });
});
