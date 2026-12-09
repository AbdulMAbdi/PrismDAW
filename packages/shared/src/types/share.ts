import type { Pattern, SongClip } from "./daw";
import type { ShaderUniforms } from "./shader";

export type SharedPreviewThemeId = "obsidian" | "daylight" | "analog" | "midnight";

export interface SharedPreviewSnapshot {
  id: string;
  createdAt: string;
  studioName: string;
  creatorName: string;
  theme: SharedPreviewThemeId;
  bpm: number;
  patterns: Record<string, Pattern>;
  songGrid: SongClip[];
  totalBars: number;
  shaderUniforms: ShaderUniforms;
  /** Populated ONLY when the creator explicitly enables "Include live studio invite link". */
  studioInviteUrl?: string;
  /** When true, listeners on /share/[id] may download .wav and .json exports. Defaults to false. */
  allowExport?: boolean;
}

export interface CreateSharedPreviewRequest {
  studioName?: string;
  creatorName?: string;
  theme?: string;
  bpm: number;
  patterns: Record<string, Pattern>;
  songGrid: SongClip[];
  shaderUniforms?: Partial<ShaderUniforms>;
  includeStudioInvite?: boolean;
  studioInviteUrl?: string;
  allowExport?: boolean;
}

export interface CreateSharedPreviewResponse {
  id: string;
  url: string;
  snapshot: SharedPreviewSnapshot;
}

export const SHARED_PREVIEW_MAX_BYTES = 256 * 1024;
export const SHARED_PREVIEW_DEFAULT_TITLE = "Untitled Studio";
