"use client";

import { useEffect, useRef, useState } from "react";
import type { UserRole } from "@prismdaw/shared";
import { computeBoothRecordingDurationSec } from "@/audio/boothCapture";
import {
  abortBoothRecording,
  startBoothRecording,
  stopBoothRecording,
} from "@/audio/boothSession";
import { EditNameIcon, InlineNameEditor } from "@/components/daw/InlineNameEditor";
import { PresenceBar } from "@/components/daw/PresenceBar";
import { RoomChat } from "@/components/daw/RoomChat";
import { getVoiceChatManager } from "@/realtime/voiceChat";
import { useJamStore } from "@/store/useJamStore";

const ROLE_LABELS: Record<UserRole, string> = {
  HOST: "Host",
  PERFORMER: "Producer",
  SPECTATOR: "Viewer",
};

export function RoomSidebar() {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState<"chat" | "voice">("chat");
  const [inVoice, setInVoice] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [pushToTalk, setPushToTalk] = useState(true);
  const [isTalking, setIsTalking] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);

  const presence = useJamStore((s) => s.presence);
  const localUserId = useJamStore((s) => s.localUserId);
  const boothRecording = useJamStore((s) => s.boothRecording);
  const boothProcessing = useJamStore((s) => s.boothProcessing);
  const boothCleanMic = useJamStore((s) => s.boothCleanMic);
  const boothTargetDurationSec = useJamStore((s) => s.boothTargetDurationSec);
  const boothStatus = useJamStore((s) => s.boothStatus);
  const boothError = useJamStore((s) => s.boothError);
  const setBoothCleanMic = useJamStore((s) => s.setBoothCleanMic);
  const transportBpm = useJamStore((s) => s.transport.bpm);
  const playbackMode = useJamStore((s) => s.transport.playbackMode ?? s.transport.mode);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const patterns = useJamStore((s) => s.patterns);
  const songClips = useJamStore((s) => s.songClips);

  const [boothElapsedSec, setBoothElapsedSec] = useState(0);
  const voiceManagerRef = useRef(getVoiceChatManager());

  const activePattern =
    (activePatternId ? patterns[activePatternId] : undefined) ?? Object.values(patterns)[0];
  const songLengthBars =
    songClips.length > 0
      ? Math.max(...songClips.map((clip) => clip.startBar + clip.lengthBars))
      : 1;
  const normalizedMode = playbackMode === "song" ? "song" : "pattern";
  const nextPassDurationSec = computeBoothRecordingDurationSec({
    mode: normalizedMode,
    bpm: transportBpm,
    activePatternLengthSteps: activePattern?.lengthSteps ?? 16,
    songLengthBars,
  });

  const stopTalkingSafely = () => {
    console.log("[RoomSidebar] stopTalkingSafely", { isTalking, inVoice });
    voiceManagerRef.current.stopPushToTalk();
    setIsTalking(false);
  };

  const handleStartTalking = () => {
    console.log("[RoomSidebar] handleStartTalking", { inVoice, isMuted, pushToTalk, localUserId });
    if (!inVoice || isMuted) return;
    setIsTalking(true);
    void voiceManagerRef.current.startPushToTalk().catch((err) => {
      console.error("[RoomSidebar] startPushToTalk failed:", err);
      setIsTalking(false);
    });
  };

  const handleToggleVoice = () => {
    const manager = voiceManagerRef.current;
    if (inVoice) {
      console.log("[RoomSidebar] Leaving voice", { localUserId });
      stopTalkingSafely();
      manager.destroy();
      setInVoice(false);
      return;
    }

    console.log("[RoomSidebar] Joining voice", {
      localUserId,
      presence: presence.map((u) => ({ userId: u.userId, displayName: u.displayName })),
    });
    setInVoice(true);
    manager.unlockRemoteAudio();
    for (const user of presence) {
      const shouldInitiate = Boolean(user.userId && user.userId !== localUserId && localUserId < user.userId);
      console.log("[RoomSidebar] Evaluating peer for connectToPeer:", {
        localUserId,
        peerUserId: user.userId,
        shouldInitiate,
      });
      if (shouldInitiate) {
        void manager.connectToPeer(user.userId);
      }
    }
  };

  useEffect(() => {
    const manager = voiceManagerRef.current;
    return () => {
      manager.destroy();
      abortBoothRecording();
    };
  }, []);

  useEffect(() => {
    if (!boothRecording) {
      return;
    }

    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setBoothElapsedSec((Date.now() - startedAt) / 1000);
    }, 100);

    return () => {
      window.clearInterval(timer);
    };
  }, [boothRecording]);

  const handleStartBooth = () => {
    setBoothElapsedSec(0);
    void startBoothRecording();
  };

  const handleStopBooth = () => {
    setBoothElapsedSec(0);
    void stopBoothRecording({ autoCutoff: false });
  };

  if (isCollapsed) {
    return (
      <aside className="flex flex-col items-center border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 lg:sticky lg:top-[57px] lg:h-[calc(100vh-57px)] lg:border-t-0 lg:border-l">
        <button
          type="button"
          onClick={() => setIsCollapsed(false)}
          className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
        >
          Open
        </button>
      </aside>
    );
  }

  return (
    <aside className="flex w-full min-w-0 flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:sticky lg:top-[57px] lg:h-[calc(100vh-57px)] lg:w-80 lg:shrink-0 lg:border-t-0 lg:border-l">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2.5">
        <div className="flex gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("chat")}
            className={`rounded px-2.5 py-1 font-semibold transition ${activeTab === "chat"
              ? "bg-[var(--bg-surface-elevated)] text-[var(--accent-primary)] shadow-sm"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
          >
            Chat
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("voice")}
            className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-semibold transition ${activeTab === "voice"
              ? "bg-[var(--bg-surface-elevated)] text-[var(--accent-primary)] shadow-sm"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
          >
            {boothRecording && (
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-stop)]"
              />
            )}
            Voice ({presence.length})
          </button>
        </div>

        <button
          type="button"
          onClick={() => setIsCollapsed(true)}
          className="rounded px-2 py-1 text-xs font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
        >
          Collapse
        </button>
      </div>

      <PresenceBar />

      {activeTab === "chat" ? (
        <RoomChat />
      ) : (
        <div className="daw-scroll flex flex-1 flex-col gap-4 overflow-y-auto p-3 text-xs">
          <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--text-primary)]">P2P Voice Channel</span>
              <span className="text-[11px] text-[var(--text-muted)]">WebRTC Mesh</span>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleToggleVoice}
                style={
                  inVoice
                    ? { backgroundColor: "var(--accent-stop)", color: "#ffffff" }
                    : {
                      backgroundColor: "var(--accent-play)",
                      color: "var(--accent-play-contrast)",
                    }
                }
                className="rounded-md px-3 py-1.5 font-semibold transition hover:opacity-90"
              >
                {inVoice ? "Leave Voice" : "Join Voice"}
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextMuted = !isMuted;
                  console.log("[RoomSidebar] Toggling mute:", { nextMuted });
                  setIsMuted(nextMuted);
                  if (nextMuted) stopTalkingSafely();
                }}
                className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-1.5 font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-control-hover)]"
              >
                {isMuted ? "Unmute" : "Mute"}
              </button>
            </div>

            <label className="flex items-center gap-2 pt-1 text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={pushToTalk}
                onChange={(e) => {
                  const nextPtt = e.target.checked;
                  console.log("[RoomSidebar] Toggling PTT mode:", { nextPtt });
                  setPushToTalk(nextPtt);
                  if (nextPtt) stopTalkingSafely();
                }}
                style={{ accentColor: "var(--accent-primary)" }}
              />
              <span>Push-to-Talk mode</span>
            </label>

            <button
              type="button"
              disabled={!inVoice || isMuted || !pushToTalk}
              onPointerDown={handleStartTalking}
              onPointerUp={stopTalkingSafely}
              onPointerLeave={stopTalkingSafely}
              onPointerCancel={stopTalkingSafely}
              onContextMenu={(e) => e.preventDefault()}
              style={{
                WebkitTouchCallout: "none",
                WebkitUserSelect: "none",
              }}
              className="w-full touch-none select-none rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isTalking ? "Transmitting..." : "Hold to Talk (PTT)"}
            </button>
          </div>

          <div className="space-y-2">
            <h3 className="text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Participants
            </h3>
            {presence.map((user) => {
              const isLocal = user.userId === localUserId;
              return (
                <div
                  key={user.userId}
                  className={`flex flex-col gap-2 rounded-lg border bg-[var(--bg-control)] px-2.5 py-2 ${
                    isLocal
                      ? "border-[var(--accent-primary)]/40"
                      : "border-[var(--border-subtle)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: user.color }}
                      />
                      {isLocal ? (
                        <button
                          type="button"
                          title="Edit your display name"
                          onClick={() => setIsEditingName((prev) => !prev)}
                          className="group flex min-w-0 items-center gap-1.5 text-left font-medium text-[var(--text-primary)] transition hover:text-[var(--accent-primary)]"
                        >
                          <span className="truncate">{user.displayName}</span>
                          <span className="shrink-0 text-[10px] font-normal text-[var(--text-muted)]">
                            (You)
                          </span>
                          <EditNameIcon className="h-3 w-3 shrink-0 text-[var(--text-muted)] transition group-hover:text-[var(--accent-primary)]" />
                        </button>
                      ) : (
                        <span className="truncate font-medium text-[var(--text-primary)]">
                          {user.displayName}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 rounded border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                      {ROLE_LABELS[user.role]}
                    </span>
                  </div>
                  {isLocal && isEditingName && (
                    <InlineNameEditor
                      initialName={user.displayName}
                      onDone={() => setIsEditingName(false)}
                    />
                  )}
                </div>
              );
            })}
          </div>

          {/* v1.5 Minimal Booth Capture Card */}
          <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-[var(--text-primary)]">Minimal Booth</span>
                <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                  v1.5
                </span>
              </div>
              {boothRecording ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-stop)]/50 bg-[var(--accent-stop)]/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent-stop)]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-stop)]" />
                  {boothElapsedSec.toFixed(1)}s / {(boothTargetDurationSec ?? nextPassDurationSec).toFixed(1)}s
                </span>
              ) : (
                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                  {normalizedMode === "song"
                    ? `Song · ${songLengthBars}b`
                    : `Pat · ${activePattern?.lengthSteps ?? 16}st`}{" "}
                  ({nextPassDurationSec.toFixed(1)}s)
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={boothRecording || boothProcessing}
                onClick={handleStartBooth}
                style={
                  !boothRecording && !boothProcessing
                    ? { backgroundColor: "var(--accent-stop)", color: "#ffffff" }
                    : undefined
                }
                className="flex-1 rounded-md px-3 py-1.5 font-semibold transition hover:opacity-90 disabled:cursor-not-allowed disabled:border disabled:border-[var(--border-subtle)] disabled:bg-[var(--bg-surface-elevated)] disabled:text-[var(--text-muted)]"
              >
                {boothProcessing ? "Decoding..." : "Enter Booth / Record Mic"}
              </button>

              {boothRecording && (
                <button
                  type="button"
                  disabled={boothProcessing}
                  onClick={handleStopBooth}
                  className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-1.5 font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-control-hover)] disabled:opacity-50"
                >
                  Stop
                </button>
              )}
            </div>

            <label className="flex items-start gap-2 pt-0.5 text-[11px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={boothCleanMic}
                disabled={boothRecording || boothProcessing}
                onChange={(e) => setBoothCleanMic(e.target.checked)}
                style={{ accentColor: "var(--accent-primary)" }}
                className="mt-0.5"
              />
              <span>
                Headphones / Clean Mic{" "}
                <span className="text-[10px] text-[var(--text-muted)]">
                  (low-latency, disables voice DSP)
                </span>
              </span>
            </label>

            {boothError && (
              <div
                role="alert"
                className="rounded-md border border-[var(--accent-stop)]/40 bg-[var(--accent-stop)]/10 px-2.5 py-1.5 text-[11px] text-[var(--accent-stop)]"
              >
                {boothError}
              </div>
            )}

            {boothStatus && !boothError && (
              <p className="font-mono text-[10px] text-[var(--text-secondary)]">{boothStatus}</p>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}