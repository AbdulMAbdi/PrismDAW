"use client";

import { useEffect, useRef, useState } from "react";
import { PRODUCER_NAME_MAX_LENGTH } from "@prismdaw/shared";
import { useJamStore } from "@/store/useJamStore";

interface InlineNameEditorProps {
  initialName: string;
  onDone: () => void;
}

export function EditNameIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M11.333 2.667a1.414 1.414 0 0 1 2 2L5.5 12.5 2.5 13.5l1-3 7.833-7.833Z" />
    </svg>
  );
}

export function InlineNameEditor({ initialName, onDone }: InlineNameEditorProps) {
  const updateLocalDisplayName = useJamStore((s) => s.updateLocalDisplayName);
  const [draft, setDraft] = useState(initialName);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  const handleSave = () => {
    const result = updateLocalDisplayName(draft);
    if (!result.valid) {
      setError(result.error);
      inputRef.current?.focus();
      return;
    }
    setError(null);
    onDone();
  };

  return (
    <div className="flex w-full flex-col gap-1.5 font-sans">
      <div className="flex items-center gap-1.5">
        <input
          ref={inputRef}
          type="text"
          value={draft}
          maxLength={PRODUCER_NAME_MAX_LENGTH}
          aria-label="Edit your display name"
          aria-invalid={error ? "true" : "false"}
          onChange={(e) => {
            setDraft(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              handleSave();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onDone();
            }
          }}
          className="min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
          placeholder="Your producer name"
        />
        <button
          type="button"
          onClick={handleSave}
          className="shrink-0 rounded-md bg-[var(--accent-primary)] px-2 py-1 text-[10px] font-semibold text-slate-950 transition hover:opacity-90"
        >
          Save
        </button>
        <button
          type="button"
          onClick={onDone}
          aria-label="Cancel editing display name"
          className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-1.5 py-1 text-[10px] font-semibold text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          Cancel
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[10px] font-medium text-[var(--accent-stop)]">
          {error}
        </p>
      )}
    </div>
  );
}
