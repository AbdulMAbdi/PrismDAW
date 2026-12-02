"use client";

import { useState } from "react";
import { useJamStore } from "@/store/useJamStore";

export function RoomSidebar() {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState<"chat" | "voice">("chat");
  const [draft, setDraft] = useState("");
  const [inVoice, setInVoice] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [pushToTalk, setPushToTalk] = useState(true);

  const presence = useJamStore((s) => s.presence);
  const chatMessages = useJamStore((s) => s.chatMessages);
  const sendChatMessage = useJamStore((s) => s.sendChatMessage);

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
    <aside className="flex w-full flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:sticky lg:top-[57px] lg:h-[calc(100vh-57px)] lg:w-80 lg:border-t-0 lg:border-l">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2.5">
        <div className="flex gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("chat")}
            className={`rounded px-2.5 py-1 font-semibold transition ${
              activeTab === "chat"
                ? "bg-[var(--bg-surface-elevated)] text-[var(--accent-primary)] shadow-sm"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            Chat
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("voice")}
            className={`rounded px-2.5 py-1 font-semibold transition ${
              activeTab === "voice"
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

      {activeTab === "chat" ? (
        <div className="flex flex-1 flex-col justify-between overflow-hidden p-3">
          <div className="daw-scroll flex-1 space-y-2 overflow-y-auto pr-1 text-xs text-[var(--text-secondary)]">
            {chatMessages.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-control)] p-4 text-center text-[var(--text-muted)]">
                Room chat ready. Connect WebSocket to stream live messages.
              </p>
            ) : (
              chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] p-2.5"
                >
                  <span className="font-semibold text-[var(--text-primary)]">
                    {msg.displayName}:{" "}
                  </span>
                  <span>{msg.content}</span>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.trim()) return;
              sendChatMessage(draft.trim());
              setDraft("");
            }}
            className="mt-3 flex gap-2 border-t border-[var(--border-subtle)] pt-3"
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Message room..."
              className="flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
            />
            <button
              type="submit"
              style={{
                backgroundColor: "var(--accent-primary)",
                color: "var(--accent-primary-contrast)",
              }}
              className="rounded-md px-3 py-1.5 text-xs font-semibold transition hover:opacity-90"
            >
              Send
            </button>
          </form>
        </div>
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
                onClick={() => setInVoice((prev) => !prev)}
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
                onClick={() => setIsMuted((prev) => !prev)}
                className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-1.5 font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-control-hover)]"
              >
                {isMuted ? "Unmute" : "Mute"}
              </button>
            </div>

            <label className="flex items-center gap-2 pt-1 text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={pushToTalk}
                onChange={(e) => setPushToTalk(e.target.checked)}
                style={{ accentColor: "var(--accent-primary)" }}
              />
              <span>Push-to-Talk mode</span>
            </label>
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
                  {user.role}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
