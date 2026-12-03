import { describe, expect, it } from "vitest";
import { VoiceChatManager } from "../voiceChat";

describe("VoiceChatManager WebRTC Push-to-Talk (Phase 5)", () => {
  it("initializes disconnected and toggles per-peer mute state", () => {
    const manager = new VoiceChatManager();
    expect(manager.getState().isConnected).toBe(false);
    expect(manager.togglePeerMute("usr-peer-1")).toBe(true);
    expect(manager.getState().mutedPeerIds).toContain("usr-peer-1");
    expect(manager.togglePeerMute("usr-peer-1")).toBe(false);
    manager.destroy();
  });

  it.todo("acquires microphone stream via getUserMedia and enables outbound track in startPushToTalk");
  it.todo("mutes outbound microphone track without closing peer connections in stopPushToTalk");
  it.todo("negotiates RTCPeerConnection SDP offer/answer and ICE candidates via JamRoomSocket");
  it.todo("detects speaking energy threshold and emits VOICE_STATE_UPDATE");
});
