"use client";

import { useEffect, useRef, useState } from "react";
import { useJamStore } from "@/store/useJamStore";

export interface RoomChatProps {
  collapsible?: boolean;
}

export function RoomChat({ collapsible = false }: RoomChatProps) {
  const [isOpen, setIsOpen] = useState(true);
  const [draft, setDraft] = useState("");
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const chatMessages = useJamStore((s) => s.chatMessages);
  const sendChatMessage = useJamStore((s) => s.sendChatMessage);

  const prevMessageCountRef = useRef(chatMessages.length);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || !isOpen) return;

    if (chatMessages.length > prevMessageCountRef.current) {
      container.scrollTop = container.scrollHeight;
    }
    prevMessageCountRef.current = chatMessages.length;
  }, [chatMessages.length, isOpen]);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    sendChatMessage(trimmed);
    setDraft("");
  };

  if (collapsible && !isOpen) {
    return (
      <div className="min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
        >
          Open Studio Chat ({chatMessages.length})
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col justify-between overflow-hidden p-3">
      {collapsible ? (
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
            Studio Chat
          </span>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            Hide
          </button>
        </div>
      ) : null}

      <div
        ref={scrollContainerRef}
        className="daw-scroll min-w-0 flex-1 space-y-2 overflow-y-auto pr-1 text-xs text-[var(--text-secondary)]"
      >
        {chatMessages.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-control)] p-4 text-center text-[var(--text-muted)]">
            Studio chat ready. Connect WebSocket to stream live messages.
          </p>
        ) : (
          chatMessages.map((msg) => (
            <div
              key={msg.id}
              className="min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] p-2.5 break-words"
            >
              <div className="mb-0.5 flex items-center justify-between gap-2">
                <span className="truncate font-semibold text-[var(--text-primary)]">
                  {msg.displayName}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                  {msg.timestamp}
                </span>
              </div>
              <p className="text-[var(--text-secondary)]">{msg.content}</p>
            </div>
          ))
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="mt-3 flex min-w-0 gap-2 border-t border-[var(--border-subtle)] pt-3"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Message studio..."
          className="min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
        />
        <button
          type="submit"
          style={{
            backgroundColor: "var(--accent-primary)",
            color: "var(--accent-primary-contrast)",
          }}
          className="shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold transition hover:opacity-90"
        >
          Send
        </button>
      </form>
    </div>
  );
}
