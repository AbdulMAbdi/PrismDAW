"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import type { ConnectionStatus, UserRole } from "@prismdaw/shared";
import { EditNameIcon, InlineNameEditor } from "@/components/daw/InlineNameEditor";
import { useJamStore } from "@/store/useJamStore";

const STATUS_META: Record<ConnectionStatus, { label: string; dotColor: string }> = {
  connected: { label: "Live", dotColor: "var(--accent-play)" },
  connecting: { label: "Connecting", dotColor: "var(--accent-primary)" },
  reconnecting: { label: "Reconnecting", dotColor: "#f59e0b" },
  disconnected: { label: "Offline", dotColor: "var(--text-muted)" },
};

const ROLE_LABELS: Record<UserRole, string> = {
  HOST: "Host",
  PERFORMER: "Producer",
  SPECTATOR: "Viewer",
};

export function PresenceBar() {
  const router = useRouter();
  const params = useParams<{ roomId?: string }>();
  const roomId = typeof params?.roomId === "string" ? params.roomId : "demo-jam";

  const connectionStatus = useJamStore((s) => s.connectionStatus);
  const presence = useJamStore((s) => s.presence);
  const localUserId = useJamStore((s) => s.localUserId);
  const patterns = useJamStore((s) => s.patterns);
  const statusInfo = STATUS_META[connectionStatus];

  const [copiedRole, setCopiedRole] = useState<"performer" | "spectator" | null>(null);
  const [isEditingName, setIsEditingName] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const localUser = presence.find((u) => u.userId === localUserId);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyInvite = async (role: "performer" | "spectator") => {
    if (typeof window === "undefined") return;
    const inviteUrl = `${window.location.origin}/studio/${encodeURIComponent(roomId)}?role=${role}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedRole(role);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopiedRole(null);
      }, 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleCreateRoom = () => {
    const nextRoomId = `jam-${crypto.randomUUID().slice(0, 6)}`;
    router.push(`/studio/${nextRoomId}`);
  };

  return (
    <div className="flex min-w-0 flex-col gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        {/* Live Connection Status Badge */}
        <div className="flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: statusInfo.dotColor }}
            aria-hidden="true"
          />
          <span>{statusInfo.label}</span>
        </div>

        {/* New Session Button */}
        <button
          type="button"
          onClick={handleCreateRoom}
          className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-primary)] transition hover:bg-[var(--bg-control-hover)]"
        >
          + New Session
        </button>
      </div>

      {/* Invite Links */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          title="Copy Studio Link (Producer)"
          onClick={() => void handleCopyInvite("performer")}
          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-1 text-[10px] font-semibold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)]"
        >
          {copiedRole === "performer" ? "Copied Link!" : "Invite Producer"}
        </button>
        <button
          type="button"
          title="Copy Studio Link (Viewer)"
          onClick={() => void handleCopyInvite("spectator")}
          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-1 text-[10px] font-semibold text-[var(--text-secondary)] transition hover:border-[var(--accent-secondary)] hover:text-[var(--text-primary)]"
        >
          {copiedRole === "spectator" ? "Copied Link!" : "Invite Viewer"}
        </button>
      </div>

      {/* Connected Collaborator Avatars / Names + Role + Active Pattern Badge */}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {presence.map((user) => {
          const isLocal = user.userId === localUserId;
          const initials = user.displayName.trim().slice(0, 2).toUpperCase() || "??";
          const roleLabel = ROLE_LABELS[user.role];
          const activePattern = user.activePatternId ? patterns[user.activePatternId] : undefined;
          const tooltip = isLocal
            ? `${user.displayName} (You · ${roleLabel}) — Click to rename`
            : activePattern
              ? `${user.displayName} (${roleLabel}) — Editing ${activePattern.name}`
              : `${user.displayName} (${roleLabel})`;

          return (
            <div
              key={user.userId}
              title={tooltip}
              className={`flex min-w-0 items-center gap-1.5 rounded-full border py-0.5 pr-2 pl-1 text-[11px] text-[var(--text-primary)] ${
                isLocal
                  ? "border-[var(--accent-primary)]/45 bg-[var(--bg-control)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-control)]"
              }`}
            >
              <span
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-slate-950"
                style={{ backgroundColor: user.color }}
              >
                {initials}
              </span>
              {isLocal ? (
                <button
                  type="button"
                  onClick={() => setIsEditingName((prev) => !prev)}
                  className="group inline-flex min-w-0 items-center gap-1 font-medium text-[var(--text-primary)] transition hover:text-[var(--accent-primary)]"
                >
                  <span className="max-w-[84px] truncate">{user.displayName}</span>
                  <EditNameIcon className="h-2.5 w-2.5 shrink-0 text-[var(--text-muted)] transition group-hover:text-[var(--accent-primary)]" />
                </button>
              ) : (
                <span className="max-w-[84px] truncate font-medium">{user.displayName}</span>
              )}
              <span className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-1 py-0 text-[9px] font-semibold text-[var(--text-muted)]">
                {roleLabel}
              </span>
              {activePattern && (
                <span
                  className="inline-flex max-w-[76px] items-center gap-1 truncate rounded-full border px-1.5 py-0 text-[10px] font-semibold leading-4 text-[var(--text-secondary)]"
                  style={{
                    borderColor: activePattern.color,
                    backgroundColor: "var(--bg-surface)",
                  }}
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: activePattern.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{activePattern.name}</span>
                </span>
              )}
            </div>
          );
        })}
      </div>

      {isEditingName && localUser && (
        <div className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-control)] p-2">
          <InlineNameEditor
            initialName={localUser.displayName}
            onDone={() => setIsEditingName(false)}
          />
        </div>
      )}
    </div>
  );
}
