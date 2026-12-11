"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { InstrumentPreset } from "@prismdaw/shared";
import {
  getSampledInstrumentStatus,
  subscribeSampledStatus,
} from "@/audio/engineSingleton";
import {
  groupInstrumentCatalog,
  INSTRUMENT_PICKER_CATEGORIES,
  previewInstrumentPreset,
  type InstrumentPickerCategoryId,
} from "@/lib/instrumentPicker";

interface InstrumentPickerPopoverProps {
  patternName: string;
  canAddMoreChannels: boolean;
  maxChannels: number;
  onAddInstrument: (instrumentId: string) => void;
  onClose: () => void;
}

function SpeakerIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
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
      <path d="M2.5 6v4h2.75L9 13V3L5.25 6H2.5Z" />
      <path d="M11.5 5.5a3.5 3.5 0 0 1 0 5" />
      <path d="M13.25 3.75a6 6 0 0 1 0 8.5" />
    </svg>
  );
}

function CheckIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
    </svg>
  );
}

function SpinnerIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      className={`${className} animate-spin`}
      aria-hidden="true"
    >
      <circle
        cx="8"
        cy="8"
        r="6"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="2"
      />
      <path
        d="M14 8a6 6 0 0 0-6-6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function InstrumentPickerPopover({
  patternName,
  canAddMoreChannels,
  maxChannels,
  onAddInstrument,
  onClose,
}: InstrumentPickerPopoverProps) {
  const [activeCategory, setActiveCategory] = useState<InstrumentPickerCategoryId>("percussion");
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);
  const [, setSampledStatusTick] = useState(0);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const addedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const groupedCatalog = useMemo(() => groupInstrumentCatalog(), []);
  const visiblePresets = groupedCatalog[activeCategory];

  useEffect(() => {
    return subscribeSampledStatus(() => {
      setSampledStatusTick((n) => n + 1);
    });
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || !panelRef.current) return;
      if (panelRef.current.contains(target)) return;
      // Ignore clicks on the toggle button itself so its onClick handles toggling cleanly
      if ((target as HTMLElement).closest?.("[data-instrument-picker-trigger='true']")) {
        return;
      }
      onClose();
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
      if (previewTimerRef.current !== null) clearTimeout(previewTimerRef.current);
      if (addedTimerRef.current !== null) clearTimeout(addedTimerRef.current);
    };
  }, [onClose]);

  const handlePreview = (preset: InstrumentPreset) => {
    const isSampled = preset.engine === "sampled";
    if (isSampled && getSampledInstrumentStatus(preset.id) !== "ready") {
      setLoadingPreviewId(preset.id);
    }
    void previewInstrumentPreset(preset).finally(() => {
      setLoadingPreviewId((current) => (current === preset.id ? null : current));
      setPreviewingId(preset.id);
      if (previewTimerRef.current !== null) {
        clearTimeout(previewTimerRef.current);
      }
      previewTimerRef.current = setTimeout(() => {
        previewTimerRef.current = null;
        setPreviewingId(null);
      }, 360);
    });
  };

  const handleAdd = (preset: InstrumentPreset) => {
    if (!canAddMoreChannels) return;
    onAddInstrument(preset.id);
    setAddedId(preset.id);
    if (addedTimerRef.current !== null) {
      clearTimeout(addedTimerRef.current);
    }
    addedTimerRef.current = setTimeout(() => {
      addedTimerRef.current = null;
      setAddedId(null);
    }, 650);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add instrument picker"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 font-sans backdrop-blur-xs md:absolute md:inset-auto md:top-full md:right-0 md:mt-2 md:block md:bg-transparent md:p-0 md:backdrop-blur-none"
    >
      <div
        ref={panelRef}
        className="flex w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl md:w-[392px] md:rounded-xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="text-xs font-semibold tracking-wide text-[var(--text-primary)] uppercase">
              Add Instrument
            </h3>
            <span className="truncate rounded-full border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
              {patternName}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close instrument picker"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] text-xs font-semibold text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            &times;
          </button>
        </div>

        {/* Category Tabs (Horizontally scrollable on narrow viewports) */}
        <div
          role="tablist"
          aria-label="Instrument categories"
          className="daw-scroll flex items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2.5 py-2"
        >
          {INSTRUMENT_PICKER_CATEGORIES.map((category) => {
            const isActive = activeCategory === category.id;
            const count = groupedCatalog[category.id].length;
            return (
              <button
                key={category.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveCategory(category.id)}
                className={[
                  "inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition",
                  isActive
                    ? "border-[var(--accent-primary)] bg-[var(--bg-control-hover)] text-[var(--text-primary)] shadow-xs"
                    : "border-transparent bg-transparent text-[var(--text-muted)] hover:bg-[var(--bg-control)] hover:text-[var(--text-secondary)]",
                ].join(" ")}
              >
                <span>{category.label}</span>
                <span className="font-mono text-[9px] opacity-70">{count}</span>
              </button>
            );
          })}
        </div>

        {/* Subheader Hint */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)]/60 px-3.5 py-1.5 text-[10px] text-[var(--text-muted)]">
          <span>Tap instrument name to audition</span>
          {!canAddMoreChannels ? (
            <span className="font-semibold text-[var(--accent-stop)]">
              Max {maxChannels} channels
            </span>
          ) : (
            <span>Stays open to add multiple</span>
          )}
        </div>

        {/* Independently Scrollable Instrument List */}
        <div className="daw-scroll max-h-[52vh] space-y-1.5 overflow-y-auto p-2.5 md:max-h-80">
          {visiblePresets.map((preset) => {
            const isPreviewing = previewingId === preset.id;
            const isJustAdded = addedId === preset.id;
            const isSampled = preset.engine === "sampled";
            const sampledStatus = isSampled ? getSampledInstrumentStatus(preset.id) : "idle";
            const isLoadingSample =
              isSampled && (sampledStatus === "loading" || loadingPreviewId === preset.id);
            const hasSampleError = isSampled && sampledStatus === "error";

            return (
              <div
                key={preset.id}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] p-1 transition hover:border-[var(--border-strong)]"
              >
                {/* Left (~70%): Click-to-Preview Audio Audition */}
                <button
                  type="button"
                  onClick={() => handlePreview(preset)}
                  aria-label={`Preview ${preset.label}`}
                  className={[
                    "group flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left transition",
                    isPreviewing
                      ? "bg-[var(--accent-primary)]/15 text-[var(--text-primary)] ring-1 ring-[var(--accent-primary)]/50"
                      : "hover:bg-[var(--bg-control-hover)]",
                  ].join(" ")}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className={[
                        "h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/20 transition-transform",
                        isPreviewing ? "scale-125" : "",
                      ].join(" ")}
                      style={{ backgroundColor: preset.defaultColor }}
                    />
                    <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                      {preset.label}
                    </span>
                    {isSampled ? (
                      <span
                        className={[
                          "shrink-0 rounded border px-1 py-0.5 font-mono text-[9px] font-semibold tracking-tight uppercase",
                          hasSampleError
                            ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                            : "border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)]",
                        ].join(" ")}
                        title={
                          hasSampleError
                            ? "Sample failed to load — click to retry"
                            : "Sampled instrument (streamed & cached)"
                        }
                      >
                        {hasSampleError ? "Retry" : "Sampled"}
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={[
                      "inline-flex shrink-0 items-center gap-1 text-[10px] transition",
                      isLoadingSample
                        ? "text-[var(--accent-primary)]"
                        : isPreviewing
                          ? "scale-110 text-[var(--accent-primary)]"
                          : "text-[var(--text-muted)] group-hover:text-[var(--text-primary)]",
                    ].join(" ")}
                  >
                    {isLoadingSample ? (
                      <SpinnerIcon className="h-3.5 w-3.5" />
                    ) : (
                      <SpeakerIcon className="h-3.5 w-3.5" />
                    )}
                  </span>
                </button>

                {/* Right (~30%): + Add to Active Pattern */}
                <button
                  type="button"
                  disabled={!canAddMoreChannels}
                  onClick={() => handleAdd(preset)}
                  aria-label={`Add ${preset.label} to ${patternName}`}
                  className={[
                    "inline-flex w-[84px] shrink-0 items-center justify-center gap-1 rounded-md border px-2 py-1.5 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40",
                    isJustAdded
                      ? "border-[var(--accent-play)]/60 bg-[var(--accent-play)]/15 text-[var(--accent-play)]"
                      : "border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]",
                  ].join(" ")}
                >
                  {isJustAdded ? (
                    <>
                      <CheckIcon className="h-3 w-3" />
                      <span>Added</span>
                    </>
                  ) : (
                    <span>+ Add</span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
