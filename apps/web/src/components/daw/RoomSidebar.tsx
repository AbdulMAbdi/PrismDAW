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
      <aside className="flex flex-col items-center border-l border-zinc-800 bg-zinc-900/80 p-2">
        <button
          type="button"
          onClick={() => setIsCollapsed(false)}
          className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:border-zinc-500"
        >
          Open
        </button>
      </aside>
    );
  }

  return (
    <aside className="flex w-full flex-col border-t border-zinc-800 bg-zinc-900/80 lg:w-80 lg:border-l lg:border-t-0">
      <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2">
        <div className="flex gap-1 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("chat")}
            className={`rounded px-2.5 py-1 font-medium ${
              activeTab === "chat"
                ? "bg-zinc-800 text-cyan-400"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Chat
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("voice")}
            className={`rounded px-2.5 py-1 font-medium ${
              activeTab === "voice"
                ? "bg-zinc-800 text-cyan-400"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Voice ({presence.length})
          </button>
        </div>

        <button
          type="button"
          onClick={() => setIsCollapsed(true)}
          className="text-xs text-zinc-500 hover:text-zinc-300"
        >
          Collapse
        </button>
      </div>

      {activeTab === "chat" ? (
        <div className="flex flex-1 flex-col justify-between p-3">
          <div className="space-y-2 overflow-y-auto text-xs text-zinc-400">
            {chatMessages.length === 0 ? (
              <p className="rounded border border-dashed border-zinc-800 p-3 text-center text-zinc-500">
                Room chat ready. Connect WebSocket to stream live messages.
              </p>
            ) : (
              chatMessages.map((msg) => (
                <div key={msg.id} className="rounded bg-zinc-950 p-2">
                  <span className="font-semibold text-zinc-200">{msg.displayName}: </span>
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
            className="mt-3 flex gap-2"
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Message room..."
              className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-cyan-500 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-cyan-400"
            >
              Send
            </button>
          </form>
        </div>
      ) : (
        <div className="flex flex-1 flex-col gap-4 p-3 text-xs">
          <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-zinc-200">P2P Voice Channel</span>
              <span className="text-[11px] text-zinc-500">WebRTC Mesh</span>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setInVoice((prev) => !prev)}
                className={`rounded px-3 py-1.5 font-semibold ${
                  inVoice
                    ? "bg-rose-500 text-white hover:bg-rose-400"
                    : "bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
                }`}
              >
                {inVoice ? "Leave Voice" : "Join Voice"}
              </button>

              <button
                type="button"
                onClick={() => setIsMuted((prev) => !prev)}
                className="rounded border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-zinc-200 hover:border-zinc-500"
              >
                {isMuted ? "Unmute" : "Mute"}
              </button>
            </div>

            <label className="flex items-center gap-2 pt-1 text-zinc-400">
              <input
                type="checkbox"
                checked={pushToTalk}
                onChange={(e) => setPushToTalk(e.target.checked)}
                className="accent-cyan-400"
              />
              <span>Push-to-Talk mode</span>
            </label>
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold text-zinc-300">Participants</h3>
            {presence.map((user) => (
              <div
                key={user.userId}
                className="flex items-center justify-between rounded border border-zinc-800 bg-zinc-950 px-2.5 py-2"
              >
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: user.color }} />
                  <span className="text-zinc-200">{user.displayName}</span>
                </div>
                <span className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-400">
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
