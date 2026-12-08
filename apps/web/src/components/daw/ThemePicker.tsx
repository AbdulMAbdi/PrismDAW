"use client";

import { useEffect, useRef, useState } from "react";
import {
  applyTheme,
  DEFAULT_THEME,
  getStoredTheme,
  THEME_OPTIONS,
  type ThemeId,
} from "@/lib/theme";

export interface ThemePickerProps {
  className?: string;
}

function PaletteSwatch({
  swatch,
  accent,
  size = "sm",
}: {
  swatch: string;
  accent: string;
  size?: "sm" | "md";
}) {
  const outerSize = size === "md" ? "h-5 w-5" : "h-4 w-4";
  const innerSize = size === "md" ? "h-2 w-2" : "h-1.5 w-1.5";
  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full border border-white/20 shadow-inner ${outerSize}`}
      style={{ backgroundColor: swatch }}
    >
      <span
        className={`rounded-full ${innerSize}`}
        style={{ backgroundColor: accent, boxShadow: `0 0 6px ${accent}` }}
      />
    </span>
  );
}

export function ThemePicker({ className }: ThemePickerProps) {
  const [theme, setTheme] = useState<ThemeId>(DEFAULT_THEME);
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setIsOpen(false);
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || !containerRef.current) return;
      if (!containerRef.current.contains(target)) {
        setIsOpen(false);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [isOpen]);

  const activeOption =
    THEME_OPTIONS.find((option) => option.id === theme) ?? THEME_OPTIONS[0]!;

  const handleSelectTheme = (nextTheme: ThemeId) => {
    setTheme(nextTheme);
    applyTheme(nextTheme);
    setIsOpen(false);
  };

  return (
    <div ref={containerRef} className={`relative font-sans ${className ?? ""}`}>
      <button
        type="button"
        aria-label={`Color theme: ${activeOption.label}`}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:border-[var(--accent-primary)]/60 hover:bg-[var(--bg-control-hover)]"
      >
        <PaletteSwatch swatch={activeOption.swatch} accent={activeOption.accent} />
        <span className="hidden sm:inline">{activeOption.label}</span>
        <svg
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`h-3 w-3 text-[var(--text-muted)] transition-transform ${
            isOpen ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        >
          <path d="m4.5 6.25 3.5 3.5 3.5-3.5" />
        </svg>
      </button>

      {isOpen ? (
        <div
          role="listbox"
          aria-label="Choose studio color theme"
          className="absolute top-full right-0 z-50 mt-1.5 w-48 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-2xl"
        >
          {THEME_OPTIONS.map((option) => {
            const isSelected = option.id === theme;
            return (
              <button
                key={option.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => handleSelectTheme(option.id)}
                className={[
                  "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition",
                  isSelected
                    ? "bg-[var(--bg-control-hover)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-control)] hover:text-[var(--text-primary)]",
                ].join(" ")}
              >
                <span className="flex items-center gap-2.5">
                  <PaletteSwatch swatch={option.swatch} accent={option.accent} size="md" />
                  <span>{option.label}</span>
                </span>
                {isSelected ? (
                  <svg
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-3.5 w-3.5 text-[var(--accent-primary)]"
                    aria-hidden="true"
                  >
                    <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
                  </svg>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
