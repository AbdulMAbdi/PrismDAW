"use client";

import { useEffect, useState } from "react";
import {
  captureSentryFeedback,
  collectStudioTelemetryContext,
  type FeedbackCategory,
} from "@/lib/telemetry";

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const FEEDBACK_CATEGORIES: ReadonlyArray<{
  value: FeedbackCategory;
  label: string;
}> = [
    { value: "bug", label: "Bug / Glitch" },
    { value: "idea", label: "Idea / Feature" },
    { value: "ux", label: "UX / Confusing Control" },
  ];

export function FeedbackModal({ isOpen, onClose }: FeedbackModalProps) {
  const [category, setCategory] = useState<FeedbackCategory>("bug");
  const [message, setMessage] = useState("");
  const [includeContext, setIncludeContext] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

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

  const handleClose = () => {
    setErrorMessage(null);
    setSubmittedId(null);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmed = message.trim();
    if (trimmed.length < 3) {
      setErrorMessage("Please enter at least 3 characters of feedback.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const studioContext = includeContext ? collectStudioTelemetryContext() : undefined;

      // Forward directly to Sentry User Feedback in the browser when configured;
      // guarded so ad-blockers or offline states never block the feedback submission flow.
      try {
        captureSentryFeedback({
          category,
          message: trimmed,
          context: studioContext,
        });
      } catch {
        // Non-blocking: fall through cleanly to /api/feedback
      }

      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          message: trimmed,
          includeContext,
          context: studioContext,
        }),
      });

      const data = (await res.json()) as { ok?: boolean; id?: string; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Unable to send feedback right now.");
      }

      setSubmittedId(data.id ?? "sent");
      setMessage("");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unable to send feedback right now.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Send Prism Studio Feedback"
      onClick={handleClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-5 text-[var(--text-primary)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <div>
            <h2 className="text-sm font-bold tracking-wide uppercase">Send Feedback</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Report a glitch, suggest a feature, or flag anything confusing
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            Close
          </button>
        </div>

        {submittedId ? (
          <div className="mt-4 space-y-3 rounded-lg border border-[var(--accent-play)]/40 bg-[var(--accent-play)]/10 p-4 text-center">
            <p className="text-xs font-semibold text-[var(--accent-play)]">
              Thanks! Your feedback was received.
            </p>
            <p className="font-mono text-[11px] text-[var(--text-secondary)]">
              Reference: {submittedId}
            </p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSubmittedId(null)}
                className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
              >
                Send Another
              </button>
              <button
                type="button"
                onClick={handleClose}
                style={{
                  backgroundColor: "var(--accent-primary)",
                  color: "var(--accent-primary-contrast)",
                }}
                className="rounded-md px-3 py-1.5 text-xs font-semibold transition hover:opacity-90"
              >
                Back to Studio
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
            <div className="space-y-1.5">
              <span className="block font-mono text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                Category
              </span>
              <div role="radiogroup" aria-label="Feedback category" className="flex flex-wrap gap-1.5">
                {FEEDBACK_CATEGORIES.map((item) => {
                  const isActive = category === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      role="radio"
                      aria-checked={isActive}
                      onClick={() => setCategory(item.value)}
                      style={
                        isActive
                          ? {
                            borderColor: "var(--accent-primary)",
                            color: "var(--accent-primary)",
                          }
                          : undefined
                      }
                      className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition ${isActive
                        ? "bg-[var(--bg-surface)] shadow-xs"
                        : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="prism-feedback-message"
                  className="font-mono text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase"
                >
                  Message
                </label>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                  {message.length} / 2000
                </span>
              </div>
              <textarea
                id="prism-feedback-message"
                rows={4}
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="What happened, or what would make Prism better?"
                className="w-full resize-y rounded-lg border border-[var(--border-strong)] bg-[var(--bg-control)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
              />
            </div>

            <label className="flex items-start gap-2 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={includeContext}
                onChange={(e) => setIncludeContext(e.target.checked)}
                style={{ accentColor: "var(--accent-primary)" }}
                className="mt-0.5"
              />
              <span>
                Include studio diagnostics
                <span className="text-[11px] text-[var(--text-muted)]">
                  (current view, mode, and browser audio support — no personal info)
                </span>
              </span>
            </label>

            {errorMessage && (
              <div
                role="alert"
                className="rounded-md border border-[var(--accent-stop)]/40 bg-[var(--accent-stop)]/10 px-3 py-2 text-xs text-[var(--accent-stop)]"
              >
                {errorMessage}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={handleClose}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || message.trim().length < 3}
                style={{
                  backgroundColor: "var(--accent-primary)",
                  color: "var(--accent-primary-contrast)",
                }}
                className="rounded-md px-4 py-1.5 text-xs font-semibold transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting ? "Sending..." : "Send Feedback"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
