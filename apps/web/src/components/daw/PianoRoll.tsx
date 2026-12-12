"use client";

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import {
  buildPastedNotes,
  clampPianoMidi,
  computeGroupMoveDelta,
  copyNotesToClipboard,
  isMelodicChannel,
  isSampledInstrumentId,
  PIANO_ROLL_BASS_CENTER_MIDI,
  PIANO_ROLL_DEFAULT_CENTER_MIDI,
  PIANO_ROLL_MAX_MIDI,
  PIANO_ROLL_MIN_MIDI,
  PIANO_ROLL_SNAP_OPTIONS,
  resolveChannelPatternVolume,
  resolvePatternChannels,
  roundStep,
  selectNotesInMarquee,
  shiftNotesByOctave,
  type ClipboardPianoNote,
} from "@prismdaw/shared";
import { getChannelSortRank } from "@/lib/channelOrder";
import { useJamStore } from "@/store/useJamStore";
import { getAudioEngine } from "@/audio/engineSingleton";
import { midiToFrequency } from "@/audio/synthEngine";

type SnapStep = (typeof PIANO_ROLL_SNAP_OPTIONS)[number];

const SNAP_LABELS: Record<SnapStep, string> = {
  1: "1 Step",
  0.5: "1/2 Step",
  0.25: "1/4 Step",
  0.125: "1/8 Step",
};

type ToolMode = "edit" | "select";

interface MarqueeRect {
  leftPx: number;
  topPx: number;
  widthPx: number;
  heightPx: number;
}

function createPastedNoteId(index: number): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `note-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `note-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`;
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
const SCALE_MODES = [
  "Piano Keys (B/W)",
  "Major",
  "Natural Minor",
  "Major Pentatonic",
  "Minor Pentatonic",
  "Dorian",
] as const;
type ScaleMode = (typeof SCALE_MODES)[number];

const SCALE_INTERVALS: Record<Exclude<ScaleMode, "Piano Keys (B/W)">, readonly number[]> = {
  Major: [0, 2, 4, 5, 7, 9, 11],
  "Natural Minor": [0, 2, 3, 5, 7, 8, 10],
  "Major Pentatonic": [0, 2, 4, 7, 9],
  "Minor Pentatonic": [0, 3, 5, 7, 10],
  Dorian: [0, 2, 3, 5, 7, 9, 10],
};

function buildPitchRows(highestMidi: number, lowestMidi: number) {
  return Array.from({ length: highestMidi - lowestMidi + 1 }, (_, idx) => {
    const midi = highestMidi - idx;
    const pitchClass = midi % 12;
    const noteName = NOTE_NAMES[pitchClass] ?? "C";
    const octave = Math.floor(midi / 12) - 1;
    const isBlackKey = noteName.includes("#");
    return {
      midi,
      pitchClass,
      label: `${noteName}${octave}`,
      isBlackKey,
    };
  });
}

// Full 5-octave studio range from C7 (MIDI 96) down to C2 (MIDI 36) — 61 semitones
const PIANO_ROLL_ROWS = buildPitchRows(PIANO_ROLL_MAX_MIDI, PIANO_ROLL_MIN_MIDI);
const PITCH_ROW_HEIGHT_PX = 25; // h-6 (24px) + 1px bottom border
const HEADER_HEIGHT_PX = 28;

export function PianoRoll() {
  const channels = useJamStore((s) => s.channels);
  const patterns = useJamStore((s) => s.patterns);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const currentStep = useJamStore((s) => s.transport.currentStep);
  const isPlaying = useJamStore((s) => s.transport.isPlaying);
  const selectedPianoChannelId = useJamStore((s) => s.selectedPianoChannelId);

  const selectPianoChannel = useJamStore((s) => s.selectPianoChannel);
  const setPianoRollSnapStep = useJamStore((s) => s.setPianoRollSnapStep);
  const activeLiveMidiNotes = useJamStore((s) => s.activeLiveMidiNotes);
  const inProgressRecordedNotes = useJamStore((s) => s.inProgressRecordedNotes);
  const isNoteRecArmed = useJamStore((s) => s.isNoteRecArmed);
  const noteRecMode = useJamStore((s) => s.noteRecMode);
  const upsertPianoNote = useJamStore((s) => s.upsertPianoNote);
  const deletePianoNote = useJamStore((s) => s.deletePianoNote);
  const lastNoteDurationSteps = useJamStore((s) => s.lastNoteDurationSteps);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const stepHeaderTrackRef = useRef<HTMLDivElement | null>(null);
  const rowsContainerRef = useRef<HTMLDivElement | null>(null);
  const justDraggedRef = useRef(false);
  const lastAutoScrollKeyRef = useRef<string | null>(null);
  const snapOverrideDurationRef = useRef<number | null>(null);
  const clipboardRef = useRef<ClipboardPianoNote[]>([]);
  const hoverPosRef = useRef<{ midi: number; step: number } | null>(null);
  const shortcutContextRef = useRef<{
    activePatternId: string | null;
    selectedChannelId: string;
    selectedChannelKind: string | undefined;
    selectionScopeKey: string;
    notes: typeof notes;
    selectedNoteIds: string[];
    totalSteps: number;
    snapStep: SnapStep;
    upsertPianoNote: typeof upsertPianoNote;
    deletePianoNote: typeof deletePianoNote;
  } | null>(null);

  const [toolMode, setToolMode] = useState<ToolMode>("edit");
  const [selectionState, setSelectionState] = useState<{ scopeKey: string; ids: string[] }>({
    scopeKey: "",
    ids: [],
  });
  const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);
  const [showGhostNotes, setShowGhostNotes] = useState(true);
  const [scaleRoot, setScaleRoot] = useState<(typeof NOTE_NAMES)[number]>("C");
  const [scaleMode, setScaleMode] = useState<ScaleMode>("Piano Keys (B/W)");
  const [snapStep, setSnapStep] = useState<SnapStep>(1);
  const [isExpanded, setIsExpanded] = useState(false);

  const activePattern = activePatternId ? patterns[activePatternId] : undefined;
  const patternChannels = resolvePatternChannels(activePattern, channels);
  const melodicChannels = Object.values(patternChannels)
    .filter((ch) => isMelodicChannel(ch))
    .sort((a, b) => getChannelSortRank(a) - getChannelSortRank(b));
  const selectedChannel = patternChannels[selectedPianoChannelId] ?? melodicChannels[0];
  const notes =
    activePattern && selectedChannel
      ? (activePattern.notesByChannel[selectedChannel.id] ?? [])
      : [];

  const selectedChannelId = selectedChannel?.id ?? "";
  const selectedChannelKind = selectedChannel?.kind;
  const selectionScopeKey = `${activePatternId ?? ""}:${selectedChannelId}`;
  const noteIdSet = new Set(notes.map((n) => n.id));
  const selectedNoteIds =
    selectionState.scopeKey === selectionScopeKey
      ? selectionState.ids.filter((id) => noteIdSet.has(id))
      : [];
  const selectedNoteIdSet = new Set(selectedNoteIds);

  const setSelectedNoteIds = (ids: string[]) => {
    setSelectionState({ scopeKey: selectionScopeKey, ids });
  };

  // Smart default vertical scroll: center on existing notes, or C3–C4 (C2–C3 for bass) on open/switch
  useEffect(() => {
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl || !selectedChannelId) return;

    const scrollKey = `${activePatternId ?? ""}:${selectedChannelId}`;
    if (lastAutoScrollKeyRef.current === scrollKey) return;
    lastAutoScrollKeyRef.current = scrollKey;

    const currentPattern = activePatternId
      ? useJamStore.getState().patterns[activePatternId]
      : undefined;
    const channelNotes = currentPattern?.notesByChannel[selectedChannelId] ?? [];
    let targetMidi =
      selectedChannelKind === "bass"
        ? PIANO_ROLL_BASS_CENTER_MIDI
        : PIANO_ROLL_DEFAULT_CENTER_MIDI;

    if (channelNotes.length > 0) {
      let minMidi = PIANO_ROLL_MAX_MIDI;
      let maxMidi = PIANO_ROLL_MIN_MIDI;
      for (const note of channelNotes) {
        if (note.midi < minMidi) minMidi = note.midi;
        if (note.midi > maxMidi) maxMidi = note.midi;
      }
      targetMidi = (minMidi + maxMidi) / 2;
    }

    const rowIndex = PIANO_ROLL_MAX_MIDI - targetMidi;
    const viewportHeight = Math.max(0, scrollEl.clientHeight - HEADER_HEIGHT_PX);
    const nextScrollTop = Math.max(
      0,
      Math.round(rowIndex * PITCH_ROW_HEIGHT_PX - viewportHeight / 2 + PITCH_ROW_HEIGHT_PX / 2),
    );

    const frameId = window.requestAnimationFrame(() => {
      scrollEl.scrollTop = nextScrollTop;
    });
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [activePatternId, selectedChannelId, selectedChannelKind]);

  // Escape key exits full-screen Piano Roll overlay without interfering with focused inputs/selects
  useEffect(() => {
    if (!isExpanded) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return;
      }
      e.preventDefault();
      setIsExpanded(false);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isExpanded]);

  const rootPitchClass = NOTE_NAMES.indexOf(scaleRoot);

  const isInScale = (pitchClass: number, isBlackKey: boolean): boolean => {
    if (scaleMode === "Piano Keys (B/W)") {
      return !isBlackKey;
    }
    const intervals = SCALE_INTERVALS[scaleMode];
    const semitoneOffset = (pitchClass - rootPitchClass + 12) % 12;
    return intervals.includes(semitoneOffset);
  };

  const isRootPitch = (pitchClass: number): boolean => {
    if (scaleMode === "Piano Keys (B/W)") return false;
    return pitchClass === rootPitchClass;
  };

  const ghostNotes =
    activePattern && selectedChannel && showGhostNotes
      ? melodicChannels
        .filter((ch) => ch.id !== selectedChannel.id)
        .flatMap((ch) =>
          (activePattern.notesByChannel[ch.id] ?? []).map((note) => ({
            ...note,
            ghostColor: ch.color,
          })),
        )
      : [];

  const handleSelectChannel = (channelId: string) => {
    selectPianoChannel(channelId);
  };

  const handleClearNotes = () => {
    if (!activePattern || !selectedChannel) return;
    for (const note of notes) {
      deletePianoNote(activePattern.id, selectedChannel.id, note.id);
    }
  };

  const handleAuditionPitch = async (midi: number) => {
    if (!selectedChannel) return;

    const { audioCtx, synth, mixer, sampled } = getAudioEngine();
    if (audioCtx.state === "suspended") {
      await audioCtx.resume();
    }

    const vol = resolveChannelPatternVolume(activePattern, selectedChannel);
    const rev = activePattern?.reverbByChannel?.[selectedChannel.id] ?? 0;
    const instrumentId = selectedChannel.instrumentId ?? selectedChannel.id;

    if (isSampledInstrumentId(instrumentId)) {
      const dest = mixer.getInsertInput(selectedChannel.mixerTrack ?? 0);
      const loaded = await sampled.preload(instrumentId, dest);
      if (!loaded) return;
      sampled.triggerNote(instrumentId, dest, audioCtx.currentTime, midi, 0.45, 0.85 * vol, rev);
      return;
    }

    const now = audioCtx.currentTime;
    const freqHz = midiToFrequency(midi);
    const insertTarget =
      (selectedChannel.mixerTrack ?? 0) > 0
        ? mixer.getInsertInput(selectedChannel.mixerTrack!)
        : null;

    synth.withTargetOutput(insertTarget, () => {
      if (selectedChannel.kind === "piano") {
        synth.triggerPiano(now, freqHz, 0.35, 0.8 * vol, rev);
      } else if (selectedChannel.kind === "guitar") {
        synth.triggerGuitar(now, freqHz, 0.45, 0.85 * vol, rev);
      } else if (selectedChannel.kind === "bass") {
        synth.triggerBass(
          selectedChannel.instrumentId ?? "sub-bass",
          now,
          freqHz,
          0.45,
          0.9 * vol,
          rev,
        );
      } else if (selectedChannel.kind === "melodic") {
        synth.triggerMelodic(
          instrumentId,
          now,
          freqHz,
          0.4,
          0.85 * vol,
          rev,
        );
      } else {
        synth.triggerSynthNote(now, freqHz, 0.35, 0.8 * vol, rev);
      }
    });
  };

  const totalSteps = Math.max(16, activePattern?.lengthSteps ?? 16);

  const handleSnapChange = (nextSnap: SnapStep) => {
    setSnapStep(nextSnap);
    setPianoRollSnapStep(nextSnap);
    snapOverrideDurationRef.current = nextSnap;
  };

  useEffect(() => {
    setPianoRollSnapStep(snapStep);
  }, [setPianoRollSnapStep, snapStep]);

  // Gently auto-scroll horizontally to keep the playhead visible when Grow recording expands bars
  useEffect(() => {
    if (!isPlaying || !isNoteRecArmed || noteRecMode !== "grow") return;
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl || scrollEl.scrollWidth <= scrollEl.clientWidth) return;

    const total = Math.max(16, activePattern?.lengthSteps ?? 16);
    const activeIdx = currentStep % total;
    const stepPx = (scrollEl.scrollWidth - 72) / total;
    const playheadX = 72 + activeIdx * stepPx;
    const visibleRight = scrollEl.scrollLeft + scrollEl.clientWidth;

    if (activeIdx === 0) {
      scrollEl.scrollTo({ left: 0, behavior: "smooth" });
    } else if (playheadX > visibleRight - 100) {
      scrollEl.scrollTo({
        left: Math.max(0, playheadX - scrollEl.clientWidth * 0.4),
        behavior: "smooth",
      });
    }
  }, [activePattern?.lengthSteps, currentStep, isNoteRecArmed, isPlaying, noteRecMode]);

  const handleCellClick = async (
    midi: number,
    stepIndex: number,
    event: ReactMouseEvent<HTMLButtonElement>,
  ) => {
    if (!activePattern || !selectedChannel) return;

    const rect = event.currentTarget.getBoundingClientRect();
    const ratioWithinCell =
      rect.width > 0
        ? Math.max(0, Math.min(0.9999, (event.clientX - rect.left) / rect.width))
        : 0;
    const snappedStart = roundStep(
      Math.max(
        0,
        Math.min(
          roundStep(totalSteps - snapStep),
          Math.floor((stepIndex + ratioWithinCell) / snapStep) * snapStep,
        ),
      ),
    );

    const preferredDuration = snapOverrideDurationRef.current ?? lastNoteDurationSteps;
    const maxDuration = roundStep(Math.max(snapStep, totalSteps - snappedStart));
    const durationSteps = roundStep(
      Math.max(snapStep, Math.min(preferredDuration, maxDuration)),
    );

    upsertPianoNote(activePattern.id, selectedChannel.id, {
      midi,
      startStep: snappedStart,
      durationSteps,
      velocity: 0.85,
    });
    await handleAuditionPitch(midi);
  };

  const handleMoveNoteStart = (
    noteId: string,
    startClientX: number,
    startClientY: number,
  ) => {
    if (!activePattern || !selectedChannel) return;

    const targetNote = notes.find((n) => n.id === noteId);
    if (!targetNote) return;

    const patternId = activePattern.id;
    const channelId = selectedChannel.id;

    // Move the entire selected group if dragging a note inside a multi-note selection
    const isGroupDrag = selectedNoteIdSet.has(noteId) && selectedNoteIds.length > 1;
    const movingNotes = isGroupDrag
      ? notes.filter((n) => selectedNoteIdSet.has(n.id))
      : [targetNote];

    const trackWidth = stepHeaderTrackRef.current?.getBoundingClientRect().width ?? 616;
    const stepWidthPx = Math.max(16, trackWidth / totalSteps);

    let lastDeltaStep = 0;
    let lastDeltaMidi = 0;
    let lastAuditionTimeMs = 0;
    let movedBeyondThreshold = false;
    justDraggedRef.current = false;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaPxX = moveEvent.clientX - startClientX;
      const deltaPxY = moveEvent.clientY - startClientY;

      if (!movedBeyondThreshold && Math.hypot(deltaPxX, deltaPxY) >= 4) {
        movedBeyondThreshold = true;
        justDraggedRef.current = true;
      }

      const { deltaMidi, deltaStep } = computeGroupMoveDelta({
        notes: movingNotes,
        totalSteps,
        snapStep,
        deltaPxX,
        deltaPxY,
        stepWidthPx,
        rowHeightPx: PITCH_ROW_HEIGHT_PX,
      });

      if (deltaStep === lastDeltaStep && deltaMidi === lastDeltaMidi) {
        return;
      }

      const pitchChanged = deltaMidi !== lastDeltaMidi;
      lastDeltaStep = deltaStep;
      lastDeltaMidi = deltaMidi;
      justDraggedRef.current = true;

      for (const orig of movingNotes) {
        upsertPianoNote(patternId, channelId, {
          ...orig,
          midi: clampPianoMidi(orig.midi + deltaMidi),
          startStep: roundStep(orig.startStep + deltaStep),
        });
      }

      if (pitchChanged) {
        const nowMs = Date.now();
        if (nowMs - lastAuditionTimeMs >= 75) {
          lastAuditionTimeMs = nowMs;
          void handleAuditionPitch(clampPianoMidi(targetNote.midi + deltaMidi));
        }
      }
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (justDraggedRef.current || movedBeyondThreshold) {
        justDraggedRef.current = true;
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 0);
      }
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  const handleMarqueeStart = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (toolMode !== "select" || event.button !== 0) return;
    const rowsEl = rowsContainerRef.current;
    const trackEl = stepHeaderTrackRef.current;
    if (!rowsEl || !trackEl) return;

    event.preventDefault();

    const rowsRect = rowsEl.getBoundingClientRect();
    const trackRect = trackEl.getBoundingClientRect();
    const originX = Math.max(0, Math.min(trackRect.width, event.clientX - trackRect.left));
    const originY = Math.max(0, Math.min(rowsRect.height, event.clientY - rowsRect.top));
    const additive = event.shiftKey;
    const baseSelection = additive ? selectedNoteIds : [];
    const snapshotNotes = notes;

    let didDrag = false;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const curX = Math.max(0, Math.min(trackRect.width, moveEvent.clientX - trackRect.left));
      const curY = Math.max(0, Math.min(rowsRect.height, moveEvent.clientY - rowsRect.top));

      if (!didDrag && Math.hypot(curX - originX, curY - originY) >= 4) {
        didDrag = true;
        justDraggedRef.current = true;
      }

      if (!didDrag) return;

      const minX = Math.min(originX, curX);
      const maxX = Math.max(originX, curX);
      const minY = Math.min(originY, curY);
      const maxY = Math.max(originY, curY);

      setMarqueeRect({
        leftPx: 64 + minX,
        topPx: minY,
        widthPx: maxX - minX,
        heightPx: maxY - minY,
      });

      const minStep = trackRect.width > 0 ? (minX / trackRect.width) * totalSteps : 0;
      const maxStep = trackRect.width > 0 ? (maxX / trackRect.width) * totalSteps : 0;
      const topRowIdx = Math.floor(minY / PITCH_ROW_HEIGHT_PX);
      const bottomRowIdx = Math.floor(maxY / PITCH_ROW_HEIGHT_PX);
      const maxMidi = clampPianoMidi(PIANO_ROLL_MAX_MIDI - topRowIdx);
      const minMidi = clampPianoMidi(PIANO_ROLL_MAX_MIDI - bottomRowIdx);

      const hitIds = selectNotesInMarquee(snapshotNotes, {
        minMidi,
        maxMidi,
        minStep,
        maxStep,
      });

      setSelectionState({
        scopeKey: selectionScopeKey,
        ids: additive ? Array.from(new Set([...baseSelection, ...hitIds])) : hitIds,
      });
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      setMarqueeRect(null);

      if (!didDrag && !additive) {
        setSelectionState({ scopeKey: selectionScopeKey, ids: [] });
      }
      if (didDrag) {
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 0);
      }
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  const handleGridMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    const rowsEl = rowsContainerRef.current;
    const trackEl = stepHeaderTrackRef.current;
    if (!rowsEl || !trackEl) return;

    const rowsRect = rowsEl.getBoundingClientRect();
    const trackRect = trackEl.getBoundingClientRect();
    const relX = event.clientX - trackRect.left;
    const relY = event.clientY - rowsRect.top;

    if (
      relX < 0 ||
      relX > trackRect.width ||
      relY < 0 ||
      relY > rowsRect.height ||
      trackRect.width <= 0
    ) {
      return;
    }

    const rawStep = (relX / trackRect.width) * totalSteps;
    const snappedStep = roundStep(
      Math.max(
        0,
        Math.min(
          roundStep(totalSteps - snapStep),
          Math.floor(rawStep / snapStep) * snapStep,
        ),
      ),
    );
    const rowIdx = Math.floor(relY / PITCH_ROW_HEIGHT_PX);
    const midi = clampPianoMidi(PIANO_ROLL_MAX_MIDI - rowIdx);
    hoverPosRef.current = { midi, step: snappedStep };
  };

  // Keep shortcut context ref synced with latest render state so keydown listener stays stable
  useEffect(() => {
    shortcutContextRef.current = {
      activePatternId,
      selectedChannelId,
      selectedChannelKind,
      selectionScopeKey,
      notes,
      selectedNoteIds,
      totalSteps,
      snapStep,
      upsertPianoNote,
      deletePianoNote,
    };
  });

  // Keyboard shortcuts: Ctrl/Cmd + A / C / X / V (paste at mouse hover location) + Delete/Backspace
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }

      const ctx = shortcutContextRef.current;
      if (!ctx || !ctx.activePatternId || !ctx.selectedChannelId) return;

      const key = e.key.toLowerCase();
      const hasModifier = e.ctrlKey || e.metaKey;
      const selectedSet = new Set(ctx.selectedNoteIds);

      if (hasModifier && key === "a") {
        e.preventDefault();
        setSelectionState({
          scopeKey: ctx.selectionScopeKey,
          ids: ctx.notes.map((n) => n.id),
        });
        return;
      }

      if (hasModifier && key === "c") {
        if (ctx.selectedNoteIds.length === 0) return;
        const selectedNotes = ctx.notes.filter((n) => selectedSet.has(n.id));
        if (selectedNotes.length === 0) return;
        e.preventDefault();
        clipboardRef.current = copyNotesToClipboard(selectedNotes);
        return;
      }

      if (hasModifier && key === "x") {
        if (ctx.selectedNoteIds.length === 0) return;
        const selectedNotes = ctx.notes.filter((n) => selectedSet.has(n.id));
        if (selectedNotes.length === 0) return;
        e.preventDefault();
        clipboardRef.current = copyNotesToClipboard(selectedNotes);
        for (const note of selectedNotes) {
          ctx.deletePianoNote(ctx.activePatternId, ctx.selectedChannelId, note.id);
        }
        setSelectionState({ scopeKey: ctx.selectionScopeKey, ids: [] });
        return;
      }

      if (hasModifier && key === "v") {
        if (clipboardRef.current.length === 0) return;
        e.preventDefault();
        const firstSelected = ctx.notes.find((n) => selectedSet.has(n.id));
        const fallbackMidi =
          firstSelected?.midi ??
          (ctx.selectedChannelKind === "bass"
            ? PIANO_ROLL_BASS_CENTER_MIDI
            : PIANO_ROLL_DEFAULT_CENTER_MIDI);
        const fallbackStep = firstSelected?.startStep ?? 0;

        const anchor = hoverPosRef.current ?? { midi: fallbackMidi, step: fallbackStep };
        const pastedSpecs = buildPastedNotes({
          clipboard: clipboardRef.current,
          anchorMidi: anchor.midi,
          anchorStep: anchor.step,
          totalSteps: ctx.totalSteps,
          snapStep: ctx.snapStep,
        });

        const newIds: string[] = [];
        pastedSpecs.forEach((spec, idx) => {
          const id = createPastedNoteId(idx);
          newIds.push(id);
          ctx.upsertPianoNote(ctx.activePatternId!, ctx.selectedChannelId, {
            ...spec,
            id,
          });
        });

        setSelectionState({ scopeKey: ctx.selectionScopeKey, ids: newIds });
        return;
      }

      if (hasModifier && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        if (ctx.selectedNoteIds.length === 0) return;
        const selectedNotes = ctx.notes.filter((n) => selectedSet.has(n.id));
        const direction = e.key === "ArrowUp" ? 1 : -1;
        const shifted = shiftNotesByOctave(selectedNotes, direction);
        if (!shifted) return;

        e.preventDefault();
        for (const note of shifted) {
          ctx.upsertPianoNote(ctx.activePatternId, ctx.selectedChannelId, note);
        }
        return;
      }

      if (!hasModifier && (key === "delete" || key === "backspace")) {
        if (ctx.selectedNoteIds.length === 0) return;
        e.preventDefault();
        for (const id of ctx.selectedNoteIds) {
          ctx.deletePianoNote(ctx.activePatternId, ctx.selectedChannelId, id);
        }
        setSelectionState({ scopeKey: ctx.selectionScopeKey, ids: [] });
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const handleResizeNoteStart = (noteId: string, startClientX: number) => {
    if (!activePattern || !selectedChannel) return;

    const targetNote = notes.find((n) => n.id === noteId);
    if (!targetNote) return;

    const patternId = activePattern.id;
    const channelId = selectedChannel.id;
    const initialDuration = targetNote.durationSteps;
    const maxDuration = roundStep(Math.max(snapStep, totalSteps - targetNote.startStep));

    const trackWidth = stepHeaderTrackRef.current?.getBoundingClientRect().width ?? 616;
    const stepWidthPx = Math.max(16, trackWidth / totalSteps);

    let lastEmittedDuration = initialDuration;
    justDraggedRef.current = false;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaPx = moveEvent.clientX - startClientX;
      const deltaSteps = roundStep(Math.round(deltaPx / stepWidthPx / snapStep) * snapStep);
      const nextDuration = roundStep(
        Math.max(snapStep, Math.min(maxDuration, initialDuration + deltaSteps)),
      );

      if (nextDuration === lastEmittedDuration) return;

      lastEmittedDuration = nextDuration;
      justDraggedRef.current = true;
      snapOverrideDurationRef.current = null;

      upsertPianoNote(patternId, channelId, {
        ...targetNote,
        durationSteps: nextDuration,
      });
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (justDraggedRef.current) {
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 0);
      }
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  const handleDeleteNote = (noteId: string) => {
    if (!activePattern || !selectedChannel) return;
    deletePianoNote(activePattern.id, selectedChannel.id, noteId);
  };

  const stepIndices = Array.from({ length: totalSteps }, (_, index) => index);
  const activeStepIndex = currentStep % totalSteps;
  const rowLayoutColumns = "64px 1fr";
  const stepColumnsTemplate = `repeat(${totalSteps}, minmax(36px, 1fr))`;
  const subStepDivisions = Math.round(1 / snapStep);
  const subStepGuideGradient =
    subStepDivisions > 1
      ? `repeating-linear-gradient(to right, transparent 0, transparent calc(${100 / subStepDivisions}% - 1px), rgba(148, 163, 184, 0.16) calc(${100 / subStepDivisions}% - 1px), rgba(148, 163, 184, 0.16) ${100 / subStepDivisions}%)`
      : undefined;

  return (
    <>
      {isExpanded ? (
        <div
          aria-hidden="true"
          onClick={() => setIsExpanded(false)}
          className="fixed inset-0 z-40 bg-black/65 backdrop-blur-xs"
        />
      ) : null}

      <section
        role={isExpanded ? "dialog" : undefined}
        aria-modal={isExpanded ? true : undefined}
        aria-label={isExpanded ? "Expanded Piano Roll" : undefined}
        className={
          isExpanded
            ? "daw-panel fixed inset-3 z-50 flex min-w-0 flex-col rounded-xl p-3 shadow-2xl select-none sm:inset-5 sm:p-4"
            : "daw-panel min-w-0 rounded-xl p-3 select-none sm:p-4"
        }
      >
        {/* Header & Melodic Channel Switcher */}
        <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div>
            <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
              Piano Roll — {selectedChannel ? selectedChannel.name : "No Instrument"}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              C2–C7 (5 octaves) &middot; {totalSteps} steps &middot; {notes.length} note(s)
              {selectedNoteIds.length > 0 ? ` · ${selectedNoteIds.length} selected` : ""}
              &middot;{" "}
              {toolMode === "select"
                ? "Drag to select, drag notes to move, Ctrl/Cmd+C/X/V"
                : "Click to place/remove, drag note to move, right edge to resize"}
            </p>
          </div>

        <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
          <div className="flex flex-wrap rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] p-0.5 text-xs">
            {melodicChannels.map((channel) => {
              const isSelected = selectedChannel?.id === channel.id;
              return (
                <button
                  key={channel.id}
                  type="button"
                  onClick={() => handleSelectChannel(channel.id)}
                  className={`flex items-center gap-1.5 rounded px-2 py-1 font-medium transition sm:px-2.5 ${
                    isSelected
                      ? "bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] shadow-sm"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: channel.color }}
                  />
                  <span>{channel.name}</span>
                </button>
              );
            })}
          </div>

          {/* Edit / Select Tool Mode Toggle */}
          <div
            role="group"
            aria-label="Piano Roll tool mode"
            className="flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] p-0.5 text-xs"
          >
            <button
              type="button"
              aria-pressed={toolMode === "edit"}
              onClick={() => setToolMode("edit")}
              className={`rounded px-2.5 py-1 font-semibold transition ${
                toolMode === "edit"
                  ? "bg-[var(--bg-surface-elevated)] text-[var(--accent-primary)] shadow-sm"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              Edit
            </button>
            <button
              type="button"
              aria-pressed={toolMode === "select"}
              onClick={() => setToolMode("select")}
              className={`rounded px-2.5 py-1 font-semibold transition ${
                toolMode === "select"
                  ? "bg-[var(--bg-surface-elevated)] text-[var(--accent-primary)] shadow-sm"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              Select{selectedNoteIds.length > 0 ? ` (${selectedNoteIds.length})` : ""}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowGhostNotes((prev) => !prev)}
            style={
              showGhostNotes
                ? {
                    borderColor: "var(--accent-primary)",
                    color: "var(--accent-primary)",
                  }
                : undefined
            }
            className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
              showGhostNotes
                ? "bg-[var(--bg-surface-elevated)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            }`}
          >
            Ghost Notes: {showGhostNotes ? "On" : "Off"}
          </button>

          <select
            aria-label="Snap granularity"
            value={String(snapStep)}
            onChange={(e) => handleSnapChange(Number(e.target.value) as SnapStep)}
            className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2 py-1 font-mono text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
          >
            {PIANO_ROLL_SNAP_OPTIONS.map((option) => (
              <option key={option} value={String(option)}>
                Snap: {SNAP_LABELS[option]}
              </option>
            ))}
          </select>

          <select
            aria-label="Scale root note"
            value={scaleRoot}
            onChange={(e) => setScaleRoot(e.target.value as (typeof NOTE_NAMES)[number])}
            className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
          >
            {NOTE_NAMES.map((noteName) => (
              <option key={noteName} value={noteName}>
                Root: {noteName}
              </option>
            ))}
          </select>

          <select
            aria-label="Scale shading mode"
            value={scaleMode}
            onChange={(e) => setScaleMode(e.target.value as ScaleMode)}
            className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
          >
            {SCALE_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {mode}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleClearNotes}
            className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent-stop)] hover:text-[var(--accent-stop)]"
          >
            Clear Notes
          </button>

          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            aria-pressed={isExpanded}
            title={isExpanded ? "Exit Full Screen (Esc)" : "Expand Piano Roll to Full Screen"}
            style={
              isExpanded
                ? {
                    borderColor: "var(--accent-primary)",
                    color: "var(--accent-primary)",
                  }
                : undefined
            }
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
              isExpanded
                ? "bg-[var(--bg-surface-elevated)]"
                : "border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
            }`}
          >
            {isExpanded ? (
              <>
                <svg
                  viewBox="0 0 24 24"
                  className="h-3.5 w-3.5 fill-none stroke-current"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M8 3v3a2 2 0 0 1-2 2H3" />
                  <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
                  <path d="M3 16h3a2 2 0 0 1 2 2v3" />
                  <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
                </svg>
                <span>Exit Full Screen</span>
              </>
            ) : (
              <>
                <svg
                  viewBox="0 0 24 24"
                  className="h-3.5 w-3.5 fill-none stroke-current"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M15 3h6v6" />
                  <path d="M9 21H3v-6" />
                  <path d="M21 3l-7 7" />
                  <path d="M3 21l7-7" />
                </svg>
                <span>Expand</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Scrollable 5-Octave Piano Grid (C2–C7, 61 rows) */}
      <div
        ref={scrollContainerRef}
        className={`daw-scroll w-full overflow-x-auto overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--grid-cell)] ${
          isExpanded ? "min-h-0 flex-1" : "max-h-80"
        }`}
      >
        <div style={{ minWidth: `max(100%, ${64 + totalSteps * 36}px)` }} className="w-full">
          {/* Step Column Header */}
          <div
            style={{ gridTemplateColumns: rowLayoutColumns }}
            className="sticky top-0 z-20 grid border-b border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] font-mono text-[10px] text-[var(--text-muted)]"
          >
            <div className="sticky left-0 z-30 border-r border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-2 py-1.5 text-center font-semibold">
              Pitch
            </div>
            <div
              ref={stepHeaderTrackRef}
              style={{ gridTemplateColumns: stepColumnsTemplate }}
              className="grid"
            >
              {stepIndices.map((stepIdx) => {
                const isBeatStart = stepIdx % 4 === 0;
                const isPlayhead = isPlaying && activeStepIndex === stepIdx;
                return (
                  <div
                    key={stepIdx}
                    style={
                      isPlayhead
                        ? {
                            backgroundColor: "var(--grid-playhead)",
                            color: "var(--accent-primary)",
                          }
                        : undefined
                    }
                    className={`border-r border-[var(--border-subtle)] py-1.5 text-center ${
                      isPlayhead
                        ? "font-bold"
                        : isBeatStart
                          ? "bg-[var(--bg-control)] font-semibold text-[var(--text-primary)]"
                          : ""
                    }`}
                  >
                    {stepIdx + 1}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Pitch Rows (C7 down to C2 — 61 semitones) */}
          <div
            ref={rowsContainerRef}
            onMouseMove={handleGridMouseMove}
            className="relative"
          >
            {PIANO_ROLL_ROWS.map((row) => {
              const inScale = isInScale(row.pitchClass, row.isBlackKey);
              const isRoot = isRootPitch(row.pitchClass);
              const isLiveHeld = activeLiveMidiNotes.includes(row.midi);
              const rowNotes = notes.filter((n) => n.midi === row.midi);
              const rowGhostNotes = ghostNotes.filter((gn) => gn.midi === row.midi);
              const rowRecordingNotes = inProgressRecordedNotes.filter((rn) => rn.midi === row.midi);

              return (
                <div
                  key={row.midi}
                  style={{ gridTemplateColumns: rowLayoutColumns }}
                  className="grid border-b border-[var(--border-subtle)]"
                >
                  {/* Sticky Left Piano Key Audition Button */}
                  <button
                    type="button"
                    onClick={() => void handleAuditionPitch(row.midi)}
                    style={{
                      backgroundColor: isLiveHeld
                        ? "var(--accent-primary)"
                        : isRoot
                          ? "var(--bg-surface)"
                          : inScale
                            ? "var(--grid-key-in-scale)"
                            : "var(--grid-key-out-scale)",
                      backgroundImage:
                        !isLiveHeld && isRoot
                          ? "linear-gradient(var(--grid-key-root), var(--grid-key-root))"
                          : undefined,
                      color: isLiveHeld
                        ? "var(--accent-primary-contrast)"
                        : isRoot
                          ? "var(--grid-key-root-text)"
                          : inScale
                            ? "var(--text-primary)"
                            : "var(--text-muted)",
                      boxShadow: isLiveHeld ? "0 0 10px var(--accent-glow)" : undefined,
                    }}
                    className="sticky left-0 z-10 flex h-6 items-center justify-between border-r border-[var(--border-strong)] px-2 font-mono text-[10px] transition hover:brightness-110"
                  >
                    <span className={isRoot ? "font-bold" : "font-medium"}>{row.label}</span>
                    <span className="text-[9px] opacity-60">{row.midi}</span>
                  </button>

                  {/* Fractional Note Track: Background Step Cells + Ghost & Active Note Overlays */}
                  <div className="relative h-6">
                    {/* Background Integer Step Cells */}
                    <div
                      style={{ gridTemplateColumns: stepColumnsTemplate }}
                      className="grid h-full"
                    >
                      {stepIndices.map((stepIdx) => {
                        const isBeatStart = stepIdx % 4 === 0;
                        const isPlayhead = isPlaying && activeStepIndex === stepIdx;
                        const cellBackgroundColor = isPlayhead
                          ? "var(--grid-playhead)"
                          : isRoot
                            ? "var(--grid-key-root)"
                            : inScale
                              ? isBeatStart
                                ? "var(--grid-cell-alt)"
                                : "var(--grid-key-in-scale)"
                              : "var(--grid-key-out-scale)";

                        return (
                          <button
                            key={stepIdx}
                            type="button"
                            aria-label={`${row.label} step ${stepIdx + 1}`}
                            onMouseDown={(e) => {
                              if (toolMode === "select") {
                                handleMarqueeStart(e);
                              }
                            }}
                            onClick={(e) => {
                              if (justDraggedRef.current) {
                                justDraggedRef.current = false;
                                return;
                              }
                              if (toolMode === "select") {
                                return;
                              }
                              void handleCellClick(row.midi, stepIdx, e);
                            }}
                            style={{
                              backgroundColor: cellBackgroundColor,
                              backgroundImage: subStepGuideGradient,
                            }}
                            className={`h-6 transition hover:brightness-110 ${
                              toolMode === "select" ? "cursor-crosshair" : ""
                            } ${
                              isBeatStart
                                ? "border-r border-[var(--border-subtle)] border-l border-l-[var(--border-strong)]"
                                : "border-r border-[var(--border-subtle)]"
                            }`}
                          />
                        );
                      })}
                    </div>

                    {/* Ghost Notes Overlay (visual-only, clicks pass straight through) */}
                    {rowGhostNotes.map((gn) => {
                      const leftPct = (gn.startStep / totalSteps) * 100;
                      const widthPct = (gn.durationSteps / totalSteps) * 100;
                      return (
                        <span
                          key={`ghost-${gn.id}`}
                          aria-hidden="true"
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            backgroundColor: gn.ghostColor,
                            opacity: 0.24,
                          }}
                          className="pointer-events-none absolute top-0 bottom-0"
                        />
                      );
                    })}

                    {/* Live In-Progress Recorded Notes Overlay */}
                    {rowRecordingNotes.map((rn, idx) => {
                      const spanSteps = Math.max(
                        snapStep,
                        activeStepIndex >= rn.startStep
                          ? activeStepIndex - rn.startStep + snapStep
                          : snapStep,
                      );
                      const clampedSpan = Math.min(spanSteps, Math.max(snapStep, totalSteps - rn.startStep));
                      const leftPct = (rn.startStep / totalSteps) * 100;
                      const widthPct = (clampedSpan / totalSteps) * 100;
                      return (
                        <span
                          key={`rec-${rn.midi}-${rn.startStep}-${idx}`}
                          aria-hidden="true"
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                          }}
                          className="pointer-events-none absolute top-0.5 bottom-0.5 animate-pulse rounded-sm border border-rose-400 bg-rose-500/45 shadow-[0_0_8px_rgba(244,63,94,0.55)]"
                        />
                      );
                    })}

                    {/* Active Channel Notes Overlay (keyed by note.id for fractional placement & multi-note cells) */}
                    {rowNotes.map((note) => {
                      const leftPct = (note.startStep / totalSteps) * 100;
                      const widthPct = (note.durationSteps / totalSteps) * 100;
                      const isSelected = selectedNoteIdSet.has(note.id);
                      return (
                        <div
                          key={note.id}
                          role="button"
                          tabIndex={0}
                          aria-pressed={isSelected}
                          aria-label={`${row.label} at step ${roundStep(note.startStep + 1)} (${note.durationSteps} step)`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (justDraggedRef.current) {
                              justDraggedRef.current = false;
                              return;
                            }
                            if (toolMode === "select" || e.shiftKey) {
                              if (e.shiftKey) {
                                const next = isSelected
                                  ? selectedNoteIds.filter((id) => id !== note.id)
                                  : [...selectedNoteIds, note.id];
                                setSelectedNoteIds(next);
                              } else {
                                setSelectedNoteIds([note.id]);
                              }
                              return;
                            }
                            handleDeleteNote(note.id);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Delete" || e.key === "Backspace") {
                              e.preventDefault();
                              handleDeleteNote(note.id);
                            }
                          }}
                          onMouseDown={(e) => {
                            if (e.button !== 0) return;
                            e.preventDefault();
                            e.stopPropagation();
                            if (toolMode === "select" && !isSelected && !e.shiftKey) {
                              setSelectedNoteIds([note.id]);
                            }
                            handleMoveNoteStart(note.id, e.clientX, e.clientY);
                          }}
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            minWidth: "4px",
                            backgroundColor: selectedChannel?.color,
                            opacity: 0.96,
                          }}
                          className={`group/note absolute top-[1px] bottom-[1px] z-[5] flex cursor-grab items-center overflow-hidden rounded-sm border-r border-black/30 text-left text-[9px] font-bold text-slate-950 shadow-sm transition-[filter] hover:brightness-110 active:cursor-grabbing ${
                            note.durationSteps >= 0.5 ? "pr-2 pl-1" : "pl-0"
                          } ${
                            isSelected
                              ? "z-[7] ring-2 ring-white ring-offset-1 ring-offset-slate-950"
                              : ""
                          }`}
                        >
                          {note.durationSteps >= 0.5 ? (
                            <span className="pointer-events-none truncate">{row.label}</span>
                          ) : null}
                          <span
                            role="presentation"
                            title="Drag right edge to resize duration"
                            onClick={(e) => e.stopPropagation()}
                            onMouseDown={(e) => {
                              if (e.button !== 0) return;
                              e.preventDefault();
                              e.stopPropagation();
                              handleResizeNoteStart(note.id, e.clientX);
                            }}
                            className="absolute top-0 right-0 bottom-0 w-2 max-w-[45%] cursor-ew-resize transition-colors hover:bg-black/20"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {/* Marquee Selection Overlay */}
            {marqueeRect ? (
              <div
                aria-hidden="true"
                style={{
                  left: `${marqueeRect.leftPx}px`,
                  top: `${marqueeRect.topPx}px`,
                  width: `${marqueeRect.widthPx}px`,
                  height: `${marqueeRect.heightPx}px`,
                }}
                className="pointer-events-none absolute z-20 rounded-xs border border-[var(--accent-primary)] bg-[var(--accent-primary)]/15"
              />
            ) : null}
          </div>
        </div>
      </div>
    </section>
    </>
  );
}