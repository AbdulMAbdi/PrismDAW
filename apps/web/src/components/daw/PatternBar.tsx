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
    if (!activePatternId) return;
    // TODO(ui): wire setPatternLength for 1-8 bar pattern resizing and confirm step/note truncation if shrinking
    setPatternLength(activePatternId, nextLengthSteps);
  };

  return (
    <section className="daw-panel flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
          Patterns
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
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
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                  isActive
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
