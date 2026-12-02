"use client";

import { useJamStore } from "@/store/useJamStore";

export function PatternBar() {
  const patterns = useJamStore((s) => s.patterns);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const createPattern = useJamStore((s) => s.createPattern);
  const selectPattern = useJamStore((s) => s.selectPattern);
  const patternList = Object.values(patterns);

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

      <button
        type="button"
        onClick={() => createPattern()}
        className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-3 py-1 text-xs font-semibold text-[var(--accent-primary)] transition hover:bg-[var(--bg-control-hover)]"
      >
        + New Pattern
      </button>
    </section>
  );
}
