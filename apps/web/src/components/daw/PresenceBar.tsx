"use client";

import type { ConnectionStatus } from "@prismdaw/shared";
import { useJamStore } from "@/store/useJamStore";

const STATUS_META: Record<ConnectionStatus, { label: string; dotColor: string }> = {
  connected: { label: "Live", dotColor: "var(--accent-play)" },
  connecting: { label: "Connecting", dotColor: "var(--accent-primary)" },
  reconnecting: { label: "Reconnecting", dotColor: "#f59e0b" },
  disconnected: { label: "Offline", dotColor: "var(--text-muted)" },
};

export function PresenceBar() {
  const connectionStatus = useJamStore((s) => s.connectionStatus);
  const presence = useJamStore((s) => s.presence);
  const statusInfo = STATUS_META[connectionStatus];

  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
      {/* Live Connection Status Badge */}
      <div className="flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
        <span
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: statusInfo.dotColor }}
          aria-hidden="true"
        />
        <span>{statusInfo.label}</span>
      </div>

      {/* Connected Collaborator Avatars / Names */}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {/* TODO(ui): display active-pattern badge per collaborator using user.activePatternId */}
        {presence.map((user) => {
          const initials = user.displayName.trim().slice(0, 2).toUpperCase() || "??";
          return (
            <div
              key={user.userId}
              title={`${user.displayName} (${user.role})`}
              className="flex min-w-0 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-control)] py-0.5 pr-2 pl-1 text-[11px] text-[var(--text-primary)]"
            >
              <span
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-slate-950"
                style={{ backgroundColor: user.color }}
              >
                {initials}
              </span>
              <span className="max-w-[92px] truncate font-medium">{user.displayName}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
