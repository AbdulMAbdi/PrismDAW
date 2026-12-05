"use client";

import { useJamStore } from "@/store/useJamStore";

const PATTERN_BAR_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

export function PatternBar() {
  const patterns = useJamStore((s) => s.patterns);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const createPattern = useJamStore((s) => s.createPattern);
  const selectPattern = useJamStore((s) => s.selectPattern);
  const setPatternLength = useJamStore((s) => s.setPatternLength);

  const patternList = Object.values(patterns);
  const activePattern = activePatternId ? patterns[activePatternId] : undefined;
  const activeLengthSteps = activePattern?.lengthSteps ?? 16;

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
          {/* TODO(ui): add click-to-rename inline <input> on pattern tabs wired to renamePattern(pattern.id, nextName).
              Guard global keyboard shortcuts (e.g. Spacebar play/pause) whenever an <input> is focused. */}
          {patternList.map((pattern) => {
            const isActive = pattern.id === activePatternId;
            return (
              <button
                key={pattern.id}
                type="button"
                onClick={() => selectPattern(pattern.id)}
                style={
                  isActive
                    ? {
                      borderColor: pattern.color,
                      backgroundColor: `${pattern.color}24`,
                    }
                    : undefined
                }
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition ${isActive
                  ? "text-[var(--text-primary)] shadow-sm"
                  : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: pattern.color }}
                />
                <span>{pattern.name}</span>
              </button>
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
