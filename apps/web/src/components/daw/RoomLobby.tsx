"use client";

import { useState } from "react";

export interface RoomLobbyProps {
  roomId: string;
  role: "performer" | "spectator" | undefined;
  defaultDisplayName: string;
  onJoin: (displayName: string) => void;
}

export function RoomLobby({ roomId, role, defaultDisplayName, onJoin }: RoomLobbyProps) {
  const [displayName, setDisplayName] = useState(defaultDisplayName);

  const isViewer = role === "spectator";
  const roleHeadline = isViewer ? "Viewer — Read-Only Mode" : "Performer — Full Studio Access";

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onJoin(displayName);
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-6 py-12 text-[var(--text-primary)]">
      <div className="daw-panel w-full max-w-md space-y-6 rounded-2xl p-6">
        <div className="space-y-2 text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-control)] px-3 py-1 font-mono text-xs text-[var(--accent-primary)]">
            <span>Joining Room:</span>
            <span className="font-bold text-[var(--text-primary)]">{roomId}</span>
          </div>

          <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
            Welcome to PrismDAW
          </h1>

          <div className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)]">
            <span
              className="h-2 w-2 rounded-full"
              style={{
                backgroundColor: isViewer ? "var(--accent-secondary)" : "var(--accent-play)",
              }}
              aria-hidden="true"
            />
            <span>{roleHeadline}</span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="lobby-display-name"
              className="block text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase"
            >
              Your Display Name
            </label>
            <input
              id="lobby-display-name"
              type="text"
              autoFocus
              maxLength={32}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={defaultDisplayName || "Producer"}
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-control)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
            />
          </div>

          {/* Placeholder Audio & Microphone Check for Phase 5 WebRTC */}
          <div className="space-y-1.5 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-control)] p-3 opacity-75">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                Audio &amp; Microphone Check
              </span>
              <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[var(--text-muted)] uppercase">
                Phase 5
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Push-to-Talk mic setup coming in Phase 5
            </p>
          </div>

          <button
            type="submit"
            style={{
              backgroundColor: "var(--accent-primary)",
              color: "var(--accent-primary-contrast)",
              boxShadow: "0 0 18px var(--accent-glow)",
            }}
            className="w-full rounded-lg px-4 py-2.5 text-sm font-semibold transition hover:opacity-90"
          >
            Join Studio
          </button>
        </form>
      </div>
    </main>
  );
}
