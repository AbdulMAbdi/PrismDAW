import { describe, expect, it } from "vitest";
import { useJamStore } from "@/store/useJamStore";
import { buildRoomWebSocketUrl, JamRoomSocket } from "../jamRoomSocket";

describe("Multiplayer realtime scaffold (Day 6)", () => {
  it("builds default room WebSocket URL and exposes initial store sync metadata", () => {
    expect(buildRoomWebSocketUrl("demo-jam")).toContain("/rooms/demo-jam/ws");

    const state = useJamStore.getState();
    expect(state.connectionStatus).toBe("disconnected");
    expect(state.lastAppliedSeq).toBe(0);
    expect(typeof state.localUserId).toBe("string");

    const socket = new JamRoomSocket();
    expect(socket.getStatus()).toBe("disconnected");
  });

  it.todo("hydrates full room state on ROOM_SNAPSHOT and updates lastAppliedSeq");
  it.todo("applies step, note, pattern length, reverb, clip, and shader deltas in applyServerMessage without echoing");
  it.todo("rejects out-of-order ServerMessage frames when message.seq <= lastAppliedSeq");
  it.todo("ignores echoed ServerMessage deltas where message.senderId === localUserId");
  it.todo("queues outbound ClientMessage frames while reconnecting and flushes them on open in JamRoomSocket");
  it.todo("uses exponential backoff when JamRoomSocket reconnects after unexpected disconnect");
  it.todo("routes client mutations, increments monotonic seq, and broadcasts deltas in JamRoomDO");
});
