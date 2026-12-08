import { sanitizeExportFilename } from "@prismdaw/shared";

export type ExportFileExtension = "wav" | "json";

/**
 * Removes one or more trailing `.wav` or `.json` extensions (case-insensitive)
 * so user-entered filenames never produce double suffixes like `track.wav.wav`.
 */
export function stripTrailingExportExtension(raw: string): string {
  let cleaned = raw.trim();
  const suffixPattern = /\.(wav|json)$/i;
  while (suffixPattern.test(cleaned)) {
    cleaned = cleaned.replace(suffixPattern, "").trim();
  }
  return cleaned;
}

/**
 * Resolves a safe download filename with the given extension, falling back to
 * the sanitized studio name and then the room code when the custom input is blank.
 * Pure helper — never mutates store or room state.
 */
export function resolveExportFilename(params: {
  customName?: string | null;
  studioName?: string | null;
  roomId: string;
  extension: ExportFileExtension;
}): string {
  const defaultBase = sanitizeExportFilename(params.studioName, params.roomId);
  const strippedCustom =
    typeof params.customName === "string"
      ? stripTrailingExportExtension(params.customName)
      : "";

  const base =
    strippedCustom.length > 0
      ? sanitizeExportFilename(strippedCustom, defaultBase)
      : defaultBase;

  return `${base}.${params.extension}`;
}
