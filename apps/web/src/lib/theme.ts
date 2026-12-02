export type ThemeId = "obsidian" | "daylight" | "analog" | "midnight";

export interface ThemeOption {
  id: ThemeId;
  label: string;
  swatch: string;
  accent: string;
}

export const THEME_OPTIONS: readonly ThemeOption[] = [
  { id: "obsidian", label: "Obsidian", swatch: "#0b0d14", accent: "#22d3ee" },
  { id: "daylight", label: "Daylight", swatch: "#f5f4ef", accent: "#4f46e5" },
  { id: "analog", label: "Analog", swatch: "#1a1613", accent: "#f59e0b" },
  { id: "midnight", label: "Midnight", swatch: "#090718", accent: "#e879f9" },
];

export const DEFAULT_THEME: ThemeId = "obsidian";
export const THEME_STORAGE_KEY = "prismdaw-theme";

function isValidThemeId(value: string | null): value is ThemeId {
  return THEME_OPTIONS.some((option) => option.id === value);
}

export function getStoredTheme(): ThemeId {
  if (typeof window === "undefined") {
    return DEFAULT_THEME;
  }

  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isValidThemeId(stored) ? stored : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function applyTheme(theme: ThemeId): void {
  if (typeof window === "undefined") return;

  document.documentElement.dataset.theme = theme;

  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}
