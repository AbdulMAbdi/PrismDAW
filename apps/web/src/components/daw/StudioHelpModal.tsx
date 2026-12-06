"use client";

import { useEffect } from "react";

interface StudioHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenFeedback?: () => void;
}

export function StudioHelpModal({ isOpen, onClose, onOpenFeedback }: StudioHelpModalProps) {
  // Capture-phase keydown guard: Escape closes modal, and studio shortcuts don't bleed through
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      const key = e.key.toLowerCase();
      const hasModifier = e.ctrlKey || e.metaKey;
      if (
        (hasModifier &&
          (key === "a" ||
            key === "c" ||
            key === "x" ||
            key === "v" ||
            e.key === "ArrowUp" ||
            e.key === "ArrowDown")) ||
        (!hasModifier && (key === "delete" || key === "backspace" || key === " "))
      ) {
        e.stopPropagation();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Prism Studio Help & Shortcuts"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="daw-scroll max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-5 text-[var(--text-primary)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <div>
            <h2 className="text-sm font-bold tracking-wide uppercase">
              Prism Studio Quick Reference
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Controls, Piano Roll shortcuts, Minimal Booth workflow &amp; collaboration
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onOpenFeedback ? (
              <button
                type="button"
                onClick={onOpenFeedback}
                className="rounded-md border border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 px-2.5 py-1 text-xs font-semibold text-[var(--accent-primary)] transition hover:bg-[var(--accent-primary)]/25"
              >
                Send Feedback
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              Close (Esc)
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {/* Transport & Song Grid */}
          <section className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)]/70 p-3">
            <h3 className="font-mono text-[11px] font-bold tracking-wider text-[var(--accent-primary)] uppercase">
              Transport &amp; Song Grid
            </h3>
            <ul className="space-y-1 text-xs text-[var(--text-secondary)]">
              <li>
                <strong className="text-[var(--text-primary)]">Pattern / Song Mode:</strong>{" "}
                Loop the active pattern or play the full multi-bar arrangement.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Bar Ruler Scrub:</strong>{" "}
                Click any bar header in Song Grid to jump the playhead immediately.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Brush Placement:</strong>{" "}
                Click empty Song Grid cells to place the active pattern (or armed Booth take); click a clip to remove it.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Export .wav:</strong>{" "}
                Renders Pattern or Song (including placed Booth takes) faster-than-real-time via OfflineAudioContext.
              </li>
            </ul>
          </section>

          {/* Piano Roll (C2–C7) */}
          <section className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)]/70 p-3">
            <h3 className="font-mono text-[11px] font-bold tracking-wider text-[var(--accent-primary)] uppercase">
              Piano Roll (C2–C7)
            </h3>
            <ul className="space-y-1 text-xs text-[var(--text-secondary)]">
              <li>
                <strong className="text-[var(--text-primary)]">Snap Grid:</strong>{" "}
                Switch between <code className="font-mono text-[11px]">1</code>,{" "}
                <code className="font-mono text-[11px]">1/2</code>,{" "}
                <code className="font-mono text-[11px]">1/4</code>, and{" "}
                <code className="font-mono text-[11px]">1/8</code> step placement &amp; resizing.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Edit Mode:</strong>{" "}
                Click grid to place, drag note body to move pitch/beat, drag right edge to resize, click note to delete.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Select Mode:</strong>{" "}
                Click or drag marquee to select notes (<code className="font-mono text-[11px]">Shift</code> adds/toggles), then drag any selected note to move the group.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Shortcuts:</strong>{" "}
                <code className="font-mono text-[11px]">Ctrl/Cmd+A</code> select all,{" "}
                <code className="font-mono text-[11px]">C</code> copy,{" "}
                <code className="font-mono text-[11px]">X</code> cut,{" "}
                <code className="font-mono text-[11px]">V</code> paste at cursor,{" "}
                <code className="font-mono text-[11px]">Ctrl/Cmd+↑/↓</code> octave shift,{" "}
                <code className="font-mono text-[11px]">Del/Backspace</code> delete.
              </li>
            </ul>
          </section>

          {/* Booth */}
          <section className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)]/70 p-3">
            <h3 className="font-mono text-[11px] font-bold tracking-wider text-[var(--accent-primary)] uppercase">
              Vocal Booth
            </h3>
            <ul className="space-y-1 text-xs text-[var(--text-secondary)]">
              <li>
                <strong className="text-[var(--text-primary)]">Synced Capture:</strong>{" "}
                Start from the Voice sidebar; auto-starts at step 1 and auto-stops with a{" "}
                <code className="font-mono text-[11px]">+1.0s</code> tail grace buffer.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Clean Mic Toggle:</strong>{" "}
                Keep Headphones / Clean Mic on to bypass browser voice DSP and reduce latency.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Take Editor:</strong>{" "}
                Standalone Play/Pause &amp; timer with trim, gain, reverb, reverse, speed/pitch, and filter controls.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Song Grid Placement:</strong>{" "}
                Click <em>Place on Song Grid</em> to brush takes onto Song tracks; unplaced takes stay editor-only.
              </li>
            </ul>
          </section>

          {/* Collaboration & Voice */}
          <section className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)]/70 p-3">
            <h3 className="font-mono text-[11px] font-bold tracking-wider text-[var(--accent-primary)] uppercase">
              Collaboration &amp; Voice
            </h3>
            <ul className="space-y-1 text-xs text-[var(--text-secondary)]">
              <li>
                <strong className="text-[var(--text-primary)]">Live Room Sync:</strong>{" "}
                Share the Studio URL to jam together in real time across patterns, notes, and Song Grid.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Pattern Soft-Locks:</strong>{" "}
                Active collaborators are shown in the sidebar so everyone can coordinate edits cleanly.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Chat &amp; Push-to-Talk:</strong>{" "}
                Switch between Chat and Voice tabs in the right sidebar to message or hold PTT to talk over WebRTC.
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
