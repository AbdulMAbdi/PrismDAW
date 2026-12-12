"use client";

import { useEffect, useRef, useState, type DragEvent, type WheelEvent } from "react";
import {
  isMelodicChannel,
  isPercussionChannel,
  isSampledInstrumentId,
  MIXER_INSERT_COUNT,
  PIANO_ROLL_MAX_MIDI,
  PIANO_ROLL_MIN_MIDI,
  resolveChannelPatternVolume,
  resolvePatternChannels,
} from "@prismdaw/shared";
import type { Channel } from "@prismdaw/shared";
import { InstrumentPickerPopover } from "@/components/daw/InstrumentPickerPopover";
import { getChannelSortRank } from "@/lib/channelOrder";
import {
  getAudioEngine,
  getSampledInstrumentStatus,
  subscribeSampledStatus,
} from "@/audio/engineSingleton";
import { midiToFrequency } from "@/audio/synthEngine";
import { useJamStore } from "@/store/useJamStore";

const MINI_PREVIEW_MIN_MIDI = PIANO_ROLL_MIN_MIDI;
const MINI_PREVIEW_MAX_MIDI = PIANO_ROLL_MAX_MIDI;
const MAX_CHANNELS = 16;

interface DropTargetState {
  channelId: string;
  position: "before" | "after";
}

function SlidersIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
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
      <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
      <circle cx="5.5" cy="4" r="1.4" fill="currentColor" />
      <circle cx="10.5" cy="8" r="1.4" fill="currentColor" />
      <circle cx="6.5" cy="12" r="1.4" fill="currentColor" />
    </svg>
  );
}

function DragHandleIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 12 16"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <circle cx="3.5" cy="3.5" r="1.15" />
      <circle cx="8.5" cy="3.5" r="1.15" />
      <circle cx="3.5" cy="8" r="1.15" />
      <circle cx="8.5" cy="8" r="1.15" />
      <circle cx="3.5" cy="12.5" r="1.15" />
      <circle cx="8.5" cy="12.5" r="1.15" />
    </svg>
  );
}

export function ChannelRack() {
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);
  const [settingsChannelId, setSettingsChannelId] = useState<string | null>(null);
  const [draggedChannelId, setDraggedChannelId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTargetState | null>(null);
  const [, setSampledStatusTick] = useState(0);
  const leftRailRef = useRef<HTMLDivElement | null>(null);
  const rightGridRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return subscribeSampledStatus(() => {
      setSampledStatusTick((n) => n + 1);
    });
  }, []);

  const handleRightGridScroll = () => {
    if (leftRailRef.current && rightGridRef.current) {
      leftRailRef.current.scrollTop = rightGridRef.current.scrollTop;
    }
  };

  const handleLeftRailWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!rightGridRef.current || Math.abs(event.deltaY) === 0) return;
    rightGridRef.current.scrollTop += event.deltaY;
    if (leftRailRef.current) {
      leftRailRef.current.scrollTop = rightGridRef.current.scrollTop;
    }
  };

  const channels = useJamStore((s) => s.channels);
  const patterns = useJamStore((s) => s.patterns);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const currentStep = useJamStore((s) => s.transport.currentStep);
  const isPlaying = useJamStore((s) => s.transport.isPlaying);
  const toggleStep = useJamStore((s) => s.toggleStep);
  const selectedPianoChannelId = useJamStore((s) => s.selectedPianoChannelId);
  const selectPianoChannel = useJamStore((s) => s.selectPianoChannel);
  const selectedLiveChannelId = useJamStore((s) => s.selectedLiveChannelId);
  const setSelectedLiveChannelId = useJamStore((s) => s.setSelectedLiveChannelId);
  const qwertyKeysEnabled = useJamStore((s) => s.qwertyKeysEnabled);
  const isNoteRecArmed = useJamStore((s) => s.isNoteRecArmed);
  const noteRecMode = useJamStore((s) => s.noteRecMode);
  const setChannelReverbSend = useJamStore((s) => s.setChannelReverbSend);

  const addChannel = useJamStore((s) => s.addChannel);
  const removeChannel = useJamStore((s) => s.removeChannel);
  const reorderChannels = useJamStore((s) => s.reorderChannels);
  const setChannelVolume = useJamStore((s) => s.setChannelVolume);
  const setChannelMixerTrack = useJamStore((s) => s.setChannelMixerTrack);
  const fillEveryNSteps = useJamStore((s) => s.fillEveryNSteps);

  // Gently keep the moving playhead visible in Channel Rack when Grow mode expands bars
  const activePatternSteps = activePatternId ? patterns[activePatternId]?.lengthSteps ?? 16 : 16;
  useEffect(() => {
    if (!isPlaying || !isNoteRecArmed || noteRecMode !== "grow") return;
    const gridEl = rightGridRef.current;
    if (!gridEl || gridEl.scrollWidth <= gridEl.clientWidth) return;

    const total = Math.max(16, activePatternSteps);
    const activeIdx = currentStep % total;
    const playheadX = (activeIdx / total) * gridEl.scrollWidth;
    const visibleRight = gridEl.scrollLeft + gridEl.clientWidth;

    if (activeIdx === 0) {
      gridEl.scrollTo({ left: 0, behavior: "smooth" });
    } else if (playheadX > visibleRight - 80) {
      gridEl.scrollTo({
        left: Math.max(0, playheadX - gridEl.clientWidth * 0.4),
        behavior: "smooth",
      });
    }
  }, [activePatternSteps, currentStep, isNoteRecArmed, isPlaying, noteRecMode]);

  const activePattern = activePatternId ? patterns[activePatternId] : undefined;
  if (!activePattern) {
    return (
      <div className="daw-panel rounded-xl p-4 text-sm text-[var(--text-muted)]">
        No active pattern selected.
      </div>
    );
  }

  const patternChannels = resolvePatternChannels(activePattern, channels);

  const handlePreviewChannel = async (channel: Channel) => {
    setSelectedLiveChannelId(channel.id);
    if (isMelodicChannel(channel)) {
      selectPianoChannel(channel.id);
    }
    const { audioCtx, synth, mixer, sampled } = getAudioEngine();
    if (audioCtx.state === "suspended") {
      await audioCtx.resume();
    }

    const vol = resolveChannelPatternVolume(activePattern, channel);
    const rev = activePattern.reverbByChannel?.[channel.id] ?? 0;
    const instrumentId = channel.instrumentId ?? channel.id;

    if (isSampledInstrumentId(instrumentId)) {
      const dest = mixer.getInsertInput(channel.mixerTrack ?? 0);
      const loaded = await sampled.preload(instrumentId, dest);
      if (!loaded) return;
      const playTime = audioCtx.currentTime;
      if (isPercussionChannel(channel)) {
        sampled.triggerDrumHit(instrumentId, dest, playTime, 0.9 * vol, rev);
      } else {
        const midi = channel.kind === "bass" ? 36 : 60;
        sampled.triggerNote(instrumentId, dest, playTime, midi, 0.45, 0.85 * vol, rev);
      }
      return;
    }

    const now = audioCtx.currentTime;
    const c4Hz = midiToFrequency(60);
    const insertTarget =
      (channel.mixerTrack ?? 0) > 0 ? mixer.getInsertInput(channel.mixerTrack!) : null;

    synth.withTargetOutput(insertTarget, () => {
      if (channel.kind === "kick") synth.triggerKick(now, 0.9 * vol, rev);
      else if (channel.kind === "snare") synth.triggerSnare(now, 0.9 * vol, rev);
      else if (channel.kind === "hihat") synth.triggerHiHat(now, 0.9 * vol, rev);
      else if (channel.kind === "percussion") {
        synth.triggerPercussion(instrumentId, now, 0.9 * vol, rev);
      } else if (channel.kind === "synth") synth.triggerSynthNote(now, 220, 0.4, 0.85 * vol, rev);
      else if (channel.kind === "piano") synth.triggerPiano(now, c4Hz, 0.4, 0.85 * vol, rev);
      else if (channel.kind === "guitar") synth.triggerGuitar(now, c4Hz, 0.5, 0.85 * vol, rev);
      else if (channel.kind === "bass") {
        const c2Hz = midiToFrequency(36);
        synth.triggerBass(channel.instrumentId ?? "sub-bass", now, c2Hz, 0.5, 0.9 * vol, rev);
      } else if (channel.kind === "melodic") {
        synth.triggerMelodic(instrumentId, now, c4Hz, 0.45, 0.85 * vol, rev);
      } else synth.triggerSynthNote(now, c4Hz, 0.4, 0.7 * vol, rev);
    });
  };

  const handleFillEveryN = (channelId: string, stepInterval: number, offset = 0) => {
    fillEveryNSteps(activePattern.id, channelId, stepInterval, offset);
  };

  const totalSteps = Math.max(16, activePattern.lengthSteps);
  const activeStepIndex = currentStep % totalSteps;
  const beatDividerCount = Math.floor((totalSteps - 1) / 4);
  // Matches exact width of percussion row: 28px step + 4px gap + 15px per beat divider (ml-1.5 + border-l + pl-2)
  const sequencerTrackWidthPx =
    totalSteps * 28 + (totalSteps - 1) * 4 + beatDividerCount * 15;
  const beatCount = Math.floor(totalSteps / 4);

  const orderedChannels = Object.values(patternChannels).sort((a, b) => {
    const rankDiff = getChannelSortRank(a) - getChannelSortRank(b);
    if (rankDiff !== 0) return rankDiff;
    return a.name.localeCompare(b.name);
  });

  const handleMoveChannel = (index: number, delta: -1 | 1) => {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= orderedChannels.length) return;
    const ids = orderedChannels.map((ch) => ch.id);
    const currentId = ids[index];
    const swapId = ids[targetIndex];
    if (!currentId || !swapId) return;
    ids[index] = swapId;
    ids[targetIndex] = currentId;
    reorderChannels(ids, activePattern.id);
  };

  const handleDragStart = (event: DragEvent<HTMLDivElement>, channelId: string) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, button")) {
      event.preventDefault();
      return;
    }
    setDraggedChannelId(channelId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", channelId);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>, targetChannelId: string) => {
    if (!draggedChannelId || draggedChannelId === targetChannelId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const midpoint = rect.top + rect.height / 2;
    const position: "before" | "after" = event.clientY < midpoint ? "before" : "after";
    setDropTarget((prev) =>
      prev?.channelId === targetChannelId && prev.position === position
        ? prev
        : { channelId: targetChannelId, position },
    );
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>, targetChannelId: string) => {
    event.preventDefault();
    const sourceId = draggedChannelId ?? event.dataTransfer.getData("text/plain");
    const position = dropTarget?.channelId === targetChannelId ? dropTarget.position : "before";

    setDraggedChannelId(null);
    setDropTarget(null);

    if (!sourceId || sourceId === targetChannelId) return;
    const ids = orderedChannels.map((ch) => ch.id).filter((id) => id !== sourceId);
    const targetIdx = ids.indexOf(targetChannelId);
    if (targetIdx === -1) return;

    const insertIdx = position === "after" ? targetIdx + 1 : targetIdx;
    ids.splice(insertIdx, 0, sourceId);
    reorderChannels(ids, activePattern.id);
  };

  const handleDragEnd = () => {
    setDraggedChannelId(null);
    setDropTarget(null);
  };

  const canAddMoreChannels = orderedChannels.length < MAX_CHANNELS;
  const canRemoveChannel = orderedChannels.length > 1;

  const settingsChannelIndex = settingsChannelId
    ? orderedChannels.findIndex((ch) => ch.id === settingsChannelId)
    : -1;
  const settingsChannel =
    settingsChannelIndex >= 0 ? orderedChannels[settingsChannelIndex] : undefined;

  return (
    <section className="daw-panel min-w-0 rounded-xl p-3 sm:p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
          Channel Rack — {activePattern.name} ({totalSteps} steps)
        </h2>

        <div className="relative flex items-center gap-2">
          <span className="hidden text-xs text-[var(--text-muted)] md:inline">
            Click instrument name to audition &middot; Drag ⋮⋮ to reorder &middot; Click melodic preview to edit in Piano Roll
          </span>
          <button
            type="button"
            data-instrument-picker-trigger="true"
            disabled={!canAddMoreChannels}
            aria-expanded={isAddMenuOpen}
            onClick={() => setIsAddMenuOpen((prev) => !prev)}
            title={
              canAddMoreChannels
                ? "Add instrument to this pattern"
                : `Maximum of ${MAX_CHANNELS} channels reached`
            }
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-control-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            + Add Instrument
          </button>

          {isAddMenuOpen ? (
            <InstrumentPickerPopover
              patternName={activePattern.name}
              canAddMoreChannels={canAddMoreChannels}
              maxChannels={MAX_CHANNELS}
              onAddInstrument={(instrumentId) => addChannel(instrumentId, activePattern.id)}
              onClose={() => setIsAddMenuOpen(false)}
            />
          ) : null}
        </div>
      </div>

      {/*
        Split-rail architecture with synchronized vertical scrolling:
        - Right track owns BOTH `overflow-x-auto` and `overflow-y-auto` inside the capped height
          (`max-h-72 sm:max-h-80`), so the horizontal scrollbar is ALWAYS visible at the bottom of
          the viewport without scrolling down first, and scrolled cells clip cleanly at the rail.
        - Left rail mirrors `scrollTop` from the right track and forwards wheel scrolling to it.
      */}
      <div className="flex min-h-0 min-w-0 items-stretch">
        {/* Fixed Left Controls Rail (scrollTop synced to right grid) */}
        <div
          ref={leftRailRef}
          onWheel={handleLeftRailWheel}
          className="z-20 max-h-72 w-[184px] shrink-0 space-y-2 overflow-y-hidden border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] pr-2 pb-4 shadow-[4px_0_12px_-6px_rgba(0,0,0,0.35)] sm:max-h-80 md:w-[436px] md:pr-2.5"
        >
            {orderedChannels.map((channel, index) => {
              const isMelodic = isMelodicChannel(channel);
              const isSelectedMelodic = selectedPianoChannelId === channel.id;
              const volumeVal = resolveChannelPatternVolume(activePattern, channel);
              const reverbVal = activePattern.reverbByChannel?.[channel.id] ?? 0;
              const isDragging = draggedChannelId === channel.id;
              const isDropBefore =
                dropTarget?.channelId === channel.id && dropTarget.position === "before";
              const isDropAfter =
                dropTarget?.channelId === channel.id && dropTarget.position === "after";

              return (
                <div
                  key={channel.id}
                  draggable
                  onDragStart={(e) => handleDragStart(e, channel.id)}
                  onDragOver={(e) => handleDragOver(e, channel.id)}
                  onDrop={(e) => handleDrop(e, channel.id)}
                  onDragEnd={handleDragEnd}
                  className={[
                    "relative flex h-10 items-center gap-1 rounded-md transition md:gap-1.5",
                    isDragging ? "opacity-45 ring-1 ring-[var(--accent-primary)]" : "",
                  ].join(" ")}
                >
                  {isDropBefore ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-1 right-0 left-0 z-30 h-0.5 rounded-full bg-[var(--accent-primary)]"
                    />
                  ) : null}
                  {isDropAfter ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute right-0 -bottom-1 left-0 z-30 h-0.5 rounded-full bg-[var(--accent-primary)]"
                    />
                  ) : null}

                  {/* Desktop Drag Handle */}
                  <span
                    title="Drag to reorder channel"
                    aria-hidden="true"
                    className="hidden h-8 w-4 shrink-0 cursor-grab items-center justify-center rounded text-[var(--text-muted)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] active:cursor-grabbing md:inline-flex"
                  >
                    <DragHandleIcon className="h-3.5 w-3" />
                  </span>

                  {/* Desktop FL-Style Mixer Insert Selector (-- = Master, 1..12 = Insert) */}
                  <select
                    aria-label={`${channel.name} mixer insert`}
                    title={
                      (channel.mixerTrack ?? 0) === 0
                        ? "Routed to Master (--) — select Insert 1–12"
                        : `Routed to Mixer Insert ${channel.mixerTrack}`
                    }
                    value={channel.mixerTrack ?? 0}
                    onChange={(e) =>
                      setChannelMixerTrack(channel.id, Number(e.target.value), activePattern.id)
                    }
                    className={`hidden h-9 w-[38px] shrink-0 cursor-pointer rounded-md border bg-[var(--bg-control)] px-1 text-center font-mono text-[10px] font-bold transition focus:border-[var(--accent-primary)] focus:outline-none md:inline-block ${
                      (channel.mixerTrack ?? 0) > 0
                        ? "border-[var(--accent-primary)]/60 text-[var(--accent-primary)]"
                        : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <option value={0}>--</option>
                    {Array.from({ length: MIXER_INSERT_COUNT }, (_, idx) => (
                      <option key={idx + 1} value={idx + 1}>
                        {idx + 1}
                      </option>
                    ))}
                  </select>

                  {/* Instrument Name + Color Dot (Audition Button) */}
                  <button
                    type="button"
                    title={
                      isSampledInstrumentId(channel.instrumentId ?? channel.id) &&
                      getSampledInstrumentStatus(channel.instrumentId ?? channel.id) === "loading"
                        ? `${channel.name} — loading samples...`
                        : `${channel.name} (click to audition)`
                    }
                    onClick={() => void handlePreviewChannel(channel)}
                    className={`flex h-9 min-w-0 flex-1 items-center justify-between gap-1.5 rounded-md border bg-[var(--bg-control)] px-2 text-left text-[11px] font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-control-hover)] md:w-[132px] md:flex-none md:px-2.5 md:text-xs ${
                      (qwertyKeysEnabled || isNoteRecArmed) && selectedLiveChannelId === channel.id
                        ? "border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/40"
                        : "border-[var(--border-subtle)]"
                    }`}
                  >
                    <span className="truncate">{channel.name}</span>
                    {isSampledInstrumentId(channel.instrumentId ?? channel.id) &&
                    getSampledInstrumentStatus(channel.instrumentId ?? channel.id) === "loading" ? (
                      <span
                        aria-label={`Loading ${channel.name} samples`}
                        className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-[var(--accent-primary)]/30 border-t-[var(--accent-primary)]"
                      />
                    ) : (
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/20"
                        style={{ backgroundColor: channel.color }}
                      />
                    )}
                  </button>

                  {/* Desktop-Only Inline Volume */}
                  <label
                    title={`Channel volume: ${Math.round(volumeVal * 100)}%`}
                    className="hidden h-9 w-[54px] shrink-0 flex-col justify-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 md:flex"
                  >
                    <span className="flex items-center justify-between font-mono text-[9px] leading-none text-[var(--text-muted)]">
                      <span>VOL</span>
                      <span>{Math.round(volumeVal * 100)}</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      aria-label={`${channel.name} volume`}
                      value={volumeVal}
                      onChange={(e) =>
                        setChannelVolume(channel.id, Number(e.target.value), activePattern.id)
                      }
                      className="daw-range h-1 w-full"
                    />
                  </label>

                  {/* Desktop-Only Inline Reverb Send */}
                  <label
                    title={`Reverb send: ${Math.round(reverbVal * 100)}%`}
                    className="hidden h-9 w-[54px] shrink-0 flex-col justify-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 md:flex"
                  >
                    <span className="flex items-center justify-between font-mono text-[9px] leading-none text-[var(--text-muted)]">
                      <span>REV</span>
                      <span>{Math.round(reverbVal * 100)}</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      aria-label={`${channel.name} reverb send`}
                      value={reverbVal}
                      onChange={(e) => setChannelReverbSend(channel.id, Number(e.target.value))}
                      className="daw-range h-1 w-full"
                    />
                  </label>

                  {/* Right Actions: Piano (all viewports for melodic) + Desktop inline /2, /4, ↑, ↓, × + Mobile settings trigger */}
                  <div className="flex shrink-0 items-center justify-end gap-1 md:w-[108px] md:gap-0.5">
                    {isMelodic ? (
                      <button
                        type="button"
                        onClick={() => selectPianoChannel(channel.id)}
                        style={
                          isSelectedMelodic
                            ? {
                              borderColor: "var(--accent-secondary)",
                              backgroundColor: "var(--accent-secondary)",
                              color: "var(--accent-secondary-contrast)",
                            }
                            : undefined
                        }
                        className={`rounded-md border px-1.5 py-1 text-[9px] font-bold tracking-wide uppercase transition md:px-2 md:py-1.5 md:text-[10px] ${
                          isSelectedMelodic
                            ? "shadow-sm"
                            : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        Piano
                      </button>
                    ) : (
                      <div className="hidden items-center gap-0.5 md:flex">
                        <button
                          type="button"
                          onClick={() => handleFillEveryN(channel.id, 2)}
                          title={`Fill every 2 steps on ${channel.name}`}
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 py-0.5 font-mono text-[9px] text-[var(--text-muted)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        >
                          /2
                        </button>
                        <button
                          type="button"
                          onClick={() => handleFillEveryN(channel.id, 4)}
                          title={`Fill every 4 steps on ${channel.name}`}
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 py-0.5 font-mono text-[9px] text-[var(--text-muted)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        >
                          /4
                        </button>
                      </div>
                    )}

                    {/* Mobile Channel Settings Trigger (< md) */}
                    <button
                      type="button"
                      onClick={() => setSettingsChannelId(channel.id)}
                      aria-label={`Channel settings for ${channel.name}`}
                      title={`Settings for ${channel.name}`}
                      className="inline-flex h-8 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] md:hidden"
                    >
                      <SlidersIcon className="h-3.5 w-3.5" />
                    </button>

                    {/* Desktop Keyboard-Accessible Reorder & Remove (md+) */}
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => handleMoveChannel(index, -1)}
                      aria-label={`Move ${channel.name} up`}
                      title="Move up"
                      className="hidden rounded px-0.5 font-mono text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] disabled:opacity-30 md:inline"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={index === orderedChannels.length - 1}
                      onClick={() => handleMoveChannel(index, 1)}
                      aria-label={`Move ${channel.name} down`}
                      title="Move down"
                      className="hidden rounded px-0.5 font-mono text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] disabled:opacity-30 md:inline"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      disabled={!canRemoveChannel}
                      onClick={() => removeChannel(channel.id, activePattern.id)}
                      aria-label={`Remove ${channel.name}`}
                      title={canRemoveChannel ? "Remove channel" : "At least 1 channel required"}
                      className="hidden rounded px-1 font-mono text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-rose-400 disabled:opacity-30 md:inline"
                    >
                      &times;
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Dedicated Horizontally & Vertically Scrollable Right Step Grid & Melodic Preview Track */}
          <div
            ref={rightGridRef}
            onScroll={handleRightGridScroll}
            className="daw-scroll max-h-72 min-w-0 flex-1 overflow-x-auto overflow-y-auto pb-1 pl-2 sm:max-h-80 md:pl-3"
          >
            <div className="w-max min-w-full space-y-2">
              {orderedChannels.map((channel) => {
                const steps = activePattern.stepsByChannel[channel.id] ?? [];
                const notes = activePattern.notesByChannel[channel.id] ?? [];
                const isMelodic = isMelodicChannel(channel);
                const isSelectedMelodic = selectedPianoChannelId === channel.id;
                const isDragging = draggedChannelId === channel.id;
                const isDropBefore =
                  dropTarget?.channelId === channel.id && dropTarget.position === "before";
                const isDropAfter =
                  dropTarget?.channelId === channel.id && dropTarget.position === "after";

                const minNoteMidi =
                  notes.length > 0
                    ? Math.min(...notes.map((n) => n.midi))
                    : MINI_PREVIEW_MIN_MIDI;
                const maxNoteMidi =
                  notes.length > 0
                    ? Math.max(...notes.map((n) => n.midi))
                    : MINI_PREVIEW_MAX_MIDI;
                // Pad by 2 semitones so single-note melodies sit centered and chords don't clip the border
                const previewMinMidi = minNoteMidi - 2;
                const previewMaxMidi = maxNoteMidi + 2;
                const previewMidiSpan = Math.max(4, previewMaxMidi - previewMinMidi);

                return (
                  <div
                    key={channel.id}
                    className={[
                      "relative flex h-10 min-w-max items-center transition",
                      isDragging ? "opacity-45" : "",
                    ].join(" ")}
                  >
                    {isDropBefore ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute -top-1 right-0 left-0 z-20 h-0.5 rounded-full bg-[var(--accent-primary)]"
                      />
                    ) : null}
                    {isDropAfter ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute right-0 -bottom-1 left-0 z-20 h-0.5 rounded-full bg-[var(--accent-primary)]"
                      />
                    ) : null}

                    {isMelodic ? (
                      /* Melodic Channels: FL Studio-style Mini Piano Roll Preview Strip */
                      <button
                        type="button"
                        onClick={() => selectPianoChannel(channel.id)}
                        aria-label={`Open ${channel.name} in Piano Roll (${notes.length} notes)`}
                        style={{ width: `${sequencerTrackWidthPx}px` }}
                        className={`relative h-9 shrink-0 overflow-hidden rounded-md border bg-[var(--grid-cell)] text-left transition hover:border-[var(--border-strong)] ${
                          isSelectedMelodic
                            ? "border-[var(--accent-secondary)] ring-1 ring-[var(--accent-secondary)]/40"
                            : "border-[var(--border-subtle)]"
                        }`}
                      >
                        {/* Subtle beat guide lines aligned to 4-step beats */}
                        {Array.from({ length: Math.max(0, beatCount - 1) }, (_, idx) => (
                          <span
                            key={idx}
                            aria-hidden="true"
                            style={{ left: `${((idx + 1) / beatCount) * 100}%` }}
                            className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--border-subtle)]"
                          />
                        ))}
                        {notes.length === 0 ? (
                          <span className="flex h-full items-center px-3 font-mono text-[10px] text-[var(--text-muted)]">
                            Click to compose {channel.name} notes in Piano Roll
                          </span>
                        ) : (
                          notes.map((note) => {
                            const pitchRatio = (note.midi - previewMinMidi) / previewMidiSpan;
                            const clampedTopPct = Math.max(
                              8,
                              Math.min(82, (1 - pitchRatio) * 76 + 8),
                            );
                            const leftPct = (note.startStep / totalSteps) * 100;
                            const widthPct = Math.max(
                              (note.durationSteps / totalSteps) * 100,
                              100 / totalSteps,
                            );

                            return (
                              <span
                                key={note.id}
                                style={{
                                  left: `${leftPct}%`,
                                  width: `${widthPct}%`,
                                  top: `${clampedTopPct}%`,
                                  backgroundColor: channel.color,
                                }}
                                className="pointer-events-none absolute h-1.5 rounded-sm opacity-90 shadow-sm"
                              />
                            );
                          })
                        )}

                        {/* Live playhead cursor */}
                        {isPlaying ? (
                          <span
                            aria-hidden="true"
                            style={{
                              left: `${(activeStepIndex / totalSteps) * 100}%`,
                              backgroundColor: "var(--accent-primary)",
                              boxShadow: "0 0 8px var(--accent-glow)",
                            }}
                            className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 transition-[left] duration-75"
                          />
                        ) : null}
                      </button>
                    ) : (
                      /* Percussion Channels: Clickable Step Sequencer Buttons */
                      <div className="flex min-w-max items-center gap-1">
                        {steps.map((step) => {
                          const isCurrentPlayhead = isPlaying && activeStepIndex === step.index;
                          const isBeatStart = step.index % 4 === 0;
                          const isOddBeatGroup = Math.floor(step.index / 4) % 2 === 1;

                          return (
                            <div
                              key={step.index}
                              className={`flex items-center ${
                                isBeatStart && step.index !== 0
                                  ? "ml-1.5 border-l border-[var(--border-strong)] pl-2"
                                  : ""
                              }`}
                            >
                              <button
                                type="button"
                                aria-label={`${channel.name} step ${step.index + 1}`}
                                aria-pressed={step.active}
                                onClick={() =>
                                  toggleStep(activePattern.id, channel.id, step.index)
                                }
                                style={{
                                  backgroundColor: step.active
                                    ? channel.color
                                    : isOddBeatGroup
                                      ? "var(--grid-cell-alt)"
                                      : "var(--grid-cell)",
                                  boxShadow: step.active
                                    ? `0 0 10px ${channel.color}55`
                                    : undefined,
                                }}
                                className={[
                                  "h-8 w-7 rounded-md border transition",
                                  step.active
                                    ? "border-black/25 dark:border-white/35"
                                    : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]",
                                  isCurrentPlayhead
                                    ? "ring-2 ring-[var(--accent-primary)] ring-offset-1 ring-offset-[var(--bg-surface)]"
                                    : "",
                                ].join(" ")}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
      </div>

      {/* Mobile Channel Settings Bottom Sheet (< md) */}
      {settingsChannel ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${settingsChannel.name} channel settings`}
          onClick={() => setSettingsChannelId(null)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 backdrop-blur-xs md:hidden"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="h-3 w-3 shrink-0 rounded-full ring-1 ring-black/20"
                  style={{ backgroundColor: settingsChannel.color }}
                />
                <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                  {settingsChannel.name}
                </h3>
                <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)] uppercase">
                  {settingsChannel.kind}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSettingsChannelId(null)}
                aria-label="Close channel settings"
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-1 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Done
              </button>
            </div>

            {/* Mixer Insert Routing + Volume & Reverb Sliders */}
            <div className="space-y-3">
              <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)]">
                <span>Mixer Insert</span>
                <select
                  aria-label={`${settingsChannel.name} mixer insert`}
                  value={settingsChannel.mixerTrack ?? 0}
                  onChange={(e) =>
                    setChannelMixerTrack(
                      settingsChannel.id,
                      Number(e.target.value),
                      activePattern.id,
                    )
                  }
                  className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                >
                  <option value={0}>-- (Master)</option>
                  {Array.from({ length: MIXER_INSERT_COUNT }, (_, idx) => (
                    <option key={idx + 1} value={idx + 1}>
                      Insert {idx + 1}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
                  <span>Volume (VOL)</span>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    {Math.round(
                      resolveChannelPatternVolume(activePattern, settingsChannel) * 100,
                    )}
                    %
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  aria-label={`${settingsChannel.name} volume`}
                  value={resolveChannelPatternVolume(activePattern, settingsChannel)}
                  onChange={(e) =>
                    setChannelVolume(
                      settingsChannel.id,
                      Number(e.target.value),
                      activePattern.id,
                    )
                  }
                  className="daw-range h-2 w-full"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
                  <span>Reverb Send (REV)</span>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    {Math.round((activePattern.reverbByChannel?.[settingsChannel.id] ?? 0) * 100)}%
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  aria-label={`${settingsChannel.name} reverb send`}
                  value={activePattern.reverbByChannel?.[settingsChannel.id] ?? 0}
                  onChange={(e) =>
                    setChannelReverbSend(settingsChannel.id, Number(e.target.value))
                  }
                  className="daw-range h-2 w-full"
                />
              </label>
            </div>

            {/* Auto-Step Fill (Percussion Only) */}
            {!isMelodicChannel(settingsChannel) ? (
              <div className="space-y-1.5">
                <span className="block text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  Quick Fill
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleFillEveryN(settingsChannel.id, 2)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-2 font-mono text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-control-hover)]"
                  >
                    Fill every 2 (/2)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFillEveryN(settingsChannel.id, 4)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-2 font-mono text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-control-hover)]"
                  >
                    Fill every 4 (/4)
                  </button>
                </div>
              </div>
            ) : null}

            {/* Reorder & Remove Actions */}
            <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={settingsChannelIndex <= 0}
                  onClick={() => handleMoveChannel(settingsChannelIndex, -1)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-strong)] disabled:opacity-40"
                >
                  ↑ Move Up
                </button>
                <button
                  type="button"
                  disabled={settingsChannelIndex >= orderedChannels.length - 1}
                  onClick={() => handleMoveChannel(settingsChannelIndex, 1)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-strong)] disabled:opacity-40"
                >
                  ↓ Move Down
                </button>
              </div>

              <button
                type="button"
                disabled={!canRemoveChannel}
                onClick={() => {
                  removeChannel(settingsChannel.id, activePattern.id);
                  setSettingsChannelId(null);
                }}
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-400 transition hover:bg-rose-500/20 disabled:opacity-40"
              >
                Remove
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
