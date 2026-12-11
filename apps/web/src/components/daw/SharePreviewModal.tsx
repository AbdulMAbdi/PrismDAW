"use client";

import { useEffect, useState } from "react";
import {
  isCustomStudioName,
  SHARED_PREVIEW_DEFAULT_TITLE,
  type CreateSharedPreviewRequest,
  type CreateSharedPreviewResponse,
} from "@prismdaw/shared";
import { getStoredTheme } from "@/lib/theme";
import { getOrCreateSessionIdentity } from "@/realtime/sessionIdentity";
import { useJamStore } from "@/store/useJamStore";

interface SharePreviewModalProps {
  isOpen: boolean;
  roomId: string;
  onClose: () => void;
}

export function SharePreviewModal({ isOpen, roomId, onClose }: SharePreviewModalProps) {
  const songTitle = useJamStore((s) => s.songTitle);
  const bpm = useJamStore((s) => s.transport.bpm);

  const [includeStudioInvite, setIncludeStudioInvite] = useState(false);
  const [allowExport, setAllowExport] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isCreating) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, isCreating, onClose]);

  if (!isOpen) return null;

  const displayStudioTitle = isCustomStudioName(songTitle)
    ? songTitle
    : SHARED_PREVIEW_DEFAULT_TITLE;

  const handleCreateAndCopy = async () => {
    if (isCreating) return;
    setIsCreating(true);
    setError(null);
    setCopied(false);

    try {
      const state = useJamStore.getState();
      const localPresence = state.presence.find((u) => u.userId === state.localUserId);
      const identity = getOrCreateSessionIdentity();
      const creatorName = localPresence?.displayName || identity.displayName || "Producer";

      const payload: CreateSharedPreviewRequest = {
        studioName: displayStudioTitle,
        creatorName,
        theme: getStoredTheme(),
        bpm: state.transport.bpm,
        patterns: state.patterns,
        songGrid: state.songClips.filter((clip) => clip.kind !== "booth"),
        shaderUniforms: state.shaderUniforms,
        mixer: state.mixer,
        includeStudioInvite,
        allowExport,
        ...(includeStudioInvite
          ? { studioInviteUrl: `/studio/${encodeURIComponent(roomId)}` }
          : {}),
      };

      const res = await fetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as Partial<CreateSharedPreviewResponse> & {
        error?: string;
      };

      if (!res.ok || !data.url) {
        throw new Error(data.error ?? "Failed to create shareable preview link.");
      }

      const fullUrl =
        typeof window !== "undefined" ? `${window.location.origin}${data.url}` : data.url;
      setCreatedUrl(fullUrl);

      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(fullUrl);
          setCopied(true);
        } catch {
          // Clipboard access may be blocked; user can still copy/open the link shown below
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create preview link.");
    } finally {
      setIsCreating(false);
    }
  };

  const handleCopyAgain = async () => {
    if (!createdUrl) return;
    try {
      await navigator.clipboard.writeText(createdUrl);
      setCopied(true);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Share Read-Only Preview"
      onClick={() => {
        if (!isCreating) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 font-sans backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-5 text-[var(--text-primary)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <div>
            <h2 className="text-sm font-bold">Share Preview</h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Create an immutable, playable link to this session
            </p>
          </div>
          <button
            type="button"
            disabled={isCreating}
            onClick={onClose}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            Close
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {/* Studio Title Preview */}
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3.5 py-2.5">
            <span className="block text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Studio Title
            </span>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {displayStudioTitle}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                {bpm} BPM
              </span>
            </div>
          </div>

          {/* Live Studio Invite Toggle (OFF by default) */}
          <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3.5 py-2.5 transition hover:border-[var(--border-strong)]">
            <div className="min-w-0">
              <span className="block text-xs font-semibold text-[var(--text-primary)]">
                Include live studio invite link
              </span>
              <span className="mt-0.5 block text-[11px] text-[var(--text-muted)]">
                Lets listeners jump into your live session
              </span>
            </div>
            <input
              type="checkbox"
              checked={includeStudioInvite}
              disabled={isCreating}
              onChange={(e) => {
                setIncludeStudioInvite(e.target.checked);
                setCreatedUrl(null);
                setCopied(false);
              }}
              style={{ accentColor: "var(--accent-primary)" }}
              className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer"
            />
          </label>

          {/* Allow Listeners to Export Toggle (OFF by default) */}
          <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3.5 py-2.5 transition hover:border-[var(--border-strong)]">
            <div className="min-w-0">
              <span className="block text-xs font-semibold text-[var(--text-primary)]">
                Allow listeners to export
              </span>
              <span className="mt-0.5 block text-[11px] text-[var(--text-muted)]">
                Adds a download button (.wav / .json) on the preview page.
              </span>
            </div>
            <input
              type="checkbox"
              checked={allowExport}
              disabled={isCreating}
              onChange={(e) => {
                setAllowExport(e.target.checked);
                setCreatedUrl(null);
                setCopied(false);
              }}
              style={{ accentColor: "var(--accent-primary)" }}
              className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer"
            />
          </label>

          {/* Minimal Booth Audio Disclaimer */}
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            <span className="font-semibold text-[var(--text-primary)]">Note:</span> Minimal Booth
            vocal/audio recordings are not included in preview links yet. Synth, drum, and
            arrangement tracks will play in full.
          </div>

          {error ? (
            <p
              role="alert"
              className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
            >
              {error}
            </p>
          ) : null}

          {createdUrl ? (
            <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-emerald-300">
                  {copied ? "Copied preview link!" : "Preview link ready"}
                </span>
                <a
                  href={createdUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-[var(--accent-primary)] underline-offset-2 hover:underline"
                >
                  Open Preview &#8599;
                </a>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={createdUrl}
                  aria-label="Generated preview link"
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-primary)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyAgain()}
                  className="shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)]"
                >
                  {copied ? "Copied!" : "Copy"}
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
          <button
            type="button"
            disabled={isCreating}
            onClick={onClose}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isCreating}
            onClick={() => void handleCreateAndCopy()}
            className="rounded-lg bg-[var(--accent-primary)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-primary-contrast)] transition hover:opacity-90 disabled:opacity-50"
          >
            {isCreating
              ? "Creating..."
              : copied
                ? "Copied!"
                : "Create & Copy Preview Link"}
          </button>
        </div>
      </div>
    </div>
  );
}
