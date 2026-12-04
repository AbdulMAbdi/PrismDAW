"use client";

import { useEffect, useState } from "react";
import {
  applyTheme,
  DEFAULT_THEME,
  getStoredTheme,
  THEME_OPTIONS,
  type ThemeId,
} from "@/lib/theme";

export interface ThemeSelectProps {
  className?: string;
}

export function ThemeSelect({ className }: ThemeSelectProps) {
  const [theme, setTheme] = useState<ThemeId>(DEFAULT_THEME);

  useEffect(() => {
    const stored = getStoredTheme();
    applyTheme(stored);
    const frameId = window.requestAnimationFrame(() => {
      setTheme(stored);
    });
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, []);

  const handleThemeChange = (nextTheme: ThemeId) => {
    setTheme(nextTheme);
    applyTheme(nextTheme);
  };

  return (
    <label
      className={
        className ??
        "flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 py-1 text-xs text-[var(--text-muted)]"
      }
    >
      <span className="text-[10px] font-semibold tracking-wider uppercase">Theme</span>
      <select
        aria-label="Color theme"
        value={theme}
        onChange={(e) => handleThemeChange(e.target.value as ThemeId)}
        className="rounded bg-[var(--bg-surface-elevated)] px-2 py-0.5 text-xs font-medium text-[var(--text-primary)] focus:outline-none"
      >
        {THEME_OPTIONS.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
