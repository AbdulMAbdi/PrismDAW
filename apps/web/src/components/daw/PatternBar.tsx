"use client";

import { useState } from "react";
import { useJamStore } from "@/store/useJamStore";

const PATTERN_BAR_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

export function PatternBar() {
  const patterns = useJamStore((s) => s.patterns);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const createPattern = useJamStore((s) => s.createPattern);
  const selectPattern = useJamStore((s) => s.selectPattern);
  const setPatternLength = useJamStore((s) => s.setPatternLength);
  const renamePattern = useJamStore((s) => s.renamePattern);

  const [editingPatternId, setEditingPatternId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");

  const patternList = Object.values(patterns);
  const activePattern = activePatternId ? patterns[activePatternId] : undefined;
  const activeLengthSteps = activePattern?.lengthSteps ?? 16;

  const beginRename = (patternId: string, currentName: string) => {
    setEditingPatternId(patternId);
    setDraftName(currentName);
  };

  const commitRename = (patternId: string, fallbackName: string) => {
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== fallbackName) {
      renamePattern(patternId, trimmed);
    }
    setEditingPatternId(null);
    setDraftName("");
  };

  const cancelRename = () => {
    setEditingPatternId(null);
    setDraftName("");
  };

  const handlePatternLengthChange = (nextLengthSteps: number) => {
    if (!activePatternId || !activePattern) return;
    if (nextLengthSteps === activeLengthSteps) return;

    if (nextLengthSteps < activeLengthSteps) {
      const hasTruncatedSteps = Object.values(activePattern.stepsByChannel).some((steps) =>
        steps.slice(nextLengthSteps).some((step) => step.active),
      );

      const hasTruncatedNotes = Object.values(activePattern.notesByChannel).some((notes) =>
        notes.some((note) => note.startStep + note.durationSteps > nextLengthSteps),
      );

      if (hasTruncatedSteps || hasTruncatedNotes) {
        const nextBars = Math.round(nextLengthSteps / 16);
        const confirmed = window.confirm(
          `Shrinking "${activePattern.name}" to ${nextBars} ${nextBars === 1 ? "bar" : "bars"
          } (${nextLengthSteps} steps) will trim active steps or notes beyond step ${nextLengthSteps}. Continue?`,
        );
        if (!confirmed) return;
      }
    }

    setPatternLength(activePatternId, nextLengthSteps);
  };

  return (
    <section className="daw-panel flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 sm:gap-3 sm:px-4 sm:py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-2.5">
        <span className="text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
          Patterns
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          {patternList.map((pattern) => {
            const isActive = pattern.id === activePatternId;
            const isEditing = editingPatternId === pattern.id;

            if (isEditing) {
              return (
                <div
                  key={pattern.id}
                  style={{
                    borderColor: pattern.color,
                    backgroundColor: `${pattern.color}24`,
                  }}
                  className="flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs"
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: pattern.color }}
                  />
                  <input
                    type="text"
                    autoFocus
                    maxLength={48}
                    aria-label={`Rename ${pattern.name}`}
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    onBlur={() => commitRename(pattern.id, pattern.name)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitRename(pattern.id, pattern.name);
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        cancelRename();
                      }
                    }}
                    className="w-28 rounded bg-[var(--bg-surface-elevated)] px-1.5 py-0.5 text-xs font-medium text-[var(--text-primary)] focus:outline-none"
                  />
                </div>
              );
            }

            return (
              <div
                key={pattern.id}
                style={
                  isActive
                    ? {
                      borderColor: pattern.color,
                      backgroundColor: `${pattern.color}24`,
                    }
                    : undefined
                }
                className={`group flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition ${isActive
                  ? "text-[var(--text-primary)] shadow-sm"
                  : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  }`}
              >
                <button
                  type="button"
                  onClick={() => selectPattern(pattern.id)}
                  onDoubleClick={() => beginRename(pattern.id, pattern.name)}
                  title={`${pattern.name} (double-click to rename)`}
                  className="flex items-center gap-1.5 text-left"
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: pattern.color }}
                  />
                  <span>{pattern.name}</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    beginRename(pattern.id, pattern.name);
                  }}
                  aria-label={`Rename ${pattern.name}`}
                  title="Rename pattern"
                  className="ml-0.5 rounded px-1 text-[10px] text-[var(--text-muted)] opacity-60 transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] group-hover:opacity-100"
                >
                  ✎
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-1 text-xs text-[var(--text-muted)]">
          <span className="text-[10px] font-semibold tracking-wider uppercase">Length</span>
          <select
            aria-label="Pattern length"
            value={activeLengthSteps}
            onChange={(e) => handlePatternLengthChange(Number(e.target.value))}
            className="rounded bg-[var(--bg-surface-elevated)] px-1.5 py-0.5 font-mono text-xs text-[var(--text-primary)] focus:outline-none"
          >
            {PATTERN_BAR_OPTIONS.map((bars) => {
              const steps = bars * 16;
              return (
                <option key={bars} value={steps}>
                  {bars} {bars === 1 ? "Bar" : "Bars"} ({steps})
                </option>
              );
            })}
          </select>
        </label>

        <button
          type="button"
          onClick={() => createPattern()}
          className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-3 py-1 text-xs font-semibold text-[var(--accent-primary)] transition hover:bg-[var(--bg-control-hover)]"
        >
          + New Pattern
        </button>
      </div>
    </section>
  );
}