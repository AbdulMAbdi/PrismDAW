"use client";

import { useEffect, useRef, useState } from "react";
import type { UserRole } from "@prismdaw/shared";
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

  const presence = useJamStore((s) => s.presence);
  const localUserId = useJamStore((s) => s.localUserId);
  const voiceManagerRef = useRef(getVoiceChatManager());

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
    return () => {
      voiceManagerRef.current.destroy();
    };
  }, []);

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
            className={`rounded px-2.5 py-1 font-semibold transition ${activeTab === "voice"
              ? "bg-[var(--bg-surface-elevated)] text-[var(--accent-primary)] shadow-sm"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
          >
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
            {presence.map((user) => (
              <div
                key={user.userId}
                className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-2"
              >
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: user.color }} />
                  <span className="font-medium text-[var(--text-primary)]">{user.displayName}</span>
                </div>
                <span className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                  {ROLE_LABELS[user.role]}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}