"use client";

import { useEffect } from "react";

interface StudioHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenFeedback?: () => void;
}

export function StudioHelpModal({ isOpen, onClose, onOpenFeedback }: StudioHelpModalProps) {
  // Capture-phase keydown guard: Escape closes modal, and studio shortcuts don't bleed through
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      const key = e.key.toLowerCase();
      const hasModifier = e.ctrlKey || e.metaKey;
      if (
        (hasModifier &&
          (key === "a" ||
            key === "c" ||
            key === "x" ||
            key === "v" ||
            e.key === "ArrowUp" ||
            e.key === "ArrowDown")) ||
        (!hasModifier && (key === "delete" || key === "backspace" || key === " "))
      ) {
        e.stopPropagation();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Prism Studio Help & Shortcuts"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] shadow-2xl"
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-sm font-bold tracking-wide uppercase">
              Prism Studio Quick Reference
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Sequencer, Live Keys &amp; MIDI, Mixer &amp; FX, Hybrid Instruments, Vocal Booth &amp; Sharing
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {onOpenFeedback ? (
              <button
                type="button"
                onClick={onOpenFeedback}
                className="rounded-md border border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 px-2.5 py-1 text-xs font-semibold text-[var(--accent-primary)] transition hover:bg-[var(--accent-primary)]/25"
              >
                Send Feedback
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              Close (Esc)
            </button>
          </div>
        </div>

        <div className="daw-scroll grid grid-cols-1 gap-4 overflow-y-auto p-5 md:grid-cols-2">
          {/* 1. Transport & Song Grid */}
          <section className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)]/70 p-3.5">
            <h3 className="font-mono text-[11px] font-bold tracking-wider text-[var(--accent-primary)] uppercase">
              Transport &amp; Song Grid
            </h3>
            <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
              <li>
                <strong className="text-[var(--text-primary)]">Pattern / Song Mode:</strong>{" "}
                Loop the active pattern or play the full multi-bar arrangement.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Bar Ruler Scrub:</strong>{" "}
                Click any bar header in Song Grid to jump the playhead immediately.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Brush Placement:</strong>{" "}
                Click empty Song Grid cells to place the active pattern (or armed Booth take); click a clip to remove it.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Export &amp; Save:</strong>{" "}
                Rename your Studio in the header to set custom filenames for{" "}
                <code className="font-mono text-[11px]">.wav</code> renders (including Mixer FX, sampled instruments, and Booth takes) and{" "}
                <code className="font-mono text-[11px]">.json</code> session saves.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Note Rec &amp; Metronome:</strong>{" "}
                Arm <code className="font-mono text-[11px]">Note Rec</code> (●) with optional{" "}
                <code className="font-mono text-[11px]">Click</code> metronome and 1-bar count-in:{" "}
                <strong className="text-[var(--text-primary)]">Grow</strong> mode auto-expands the pattern as you play (up to 8 bars) and captures true key-hold note lengths, while{" "}
                <strong className="text-[var(--text-primary)]">Loop</strong> mode overdubs within the current pattern length.
              </li>
            </ul>
          </section>

          {/* 2. Piano Roll, Keys & MIDI (C2–C7) */}
          <section className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)]/70 p-3.5">
            <h3 className="font-mono text-[11px] font-bold tracking-wider text-[var(--accent-primary)] uppercase">
              Piano Roll, Keys &amp; MIDI (C2–C7)
            </h3>
            <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
              <li>
                <strong className="text-[var(--text-primary)]">Snap Grid:</strong>{" "}
                Switch between <code className="font-mono text-[11px]">1</code>,{" "}
                <code className="font-mono text-[11px]">1/2</code>,{" "}
                <code className="font-mono text-[11px]">1/4</code>, and{" "}
                <code className="font-mono text-[11px]">1/8</code> step placement &amp; resizing.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Edit Mode:</strong>{" "}
                Click grid to place, drag note body to move pitch/beat, drag right edge to resize, click note to delete.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Select Mode:</strong>{" "}
                Click or drag marquee to select notes (<code className="font-mono text-[11px]">Shift</code> adds/toggles), then drag any selected note to move the group.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Shortcuts:</strong>{" "}
                <code className="font-mono text-[11px]">Ctrl/Cmd+A</code> select all,{" "}
                <code className="font-mono text-[11px]">C</code> copy,{" "}
                <code className="font-mono text-[11px]">X</code> cut,{" "}
                <code className="font-mono text-[11px]">V</code> paste at cursor,{" "}
                <code className="font-mono text-[11px]">Ctrl/Cmd+↑/↓</code> octave shift,{" "}
                <code className="font-mono text-[11px]">Del/Backspace</code> delete.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">QWERTY Keys Mode:</strong>{" "}
                Toggle <code className="font-mono text-[11px]">Keys</code> in the toolbar to play two chromatic octaves (<code className="font-mono text-[11px]">Z–M</code> lower, <code className="font-mono text-[11px]">Q–I</code> upper) and shift octaves (<code className="font-mono text-[11px]">C2–C7</code>) with <code className="font-mono text-[11px]">[</code> / <code className="font-mono text-[11px]">]</code>.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Hardware MIDI:</strong>{" "}
                Click <code className="font-mono text-[11px]">MIDI</code> (Chrome, Edge, Firefox) to connect USB/Bluetooth controllers with velocity and sustain pedal (<code className="font-mono text-[11px]">CC 64</code>) support for live jamming and quantized chord overdubbing.
              </li>
            </ul>
          </section>

          {/* 3. Mixer & Stock FX */}
          <section className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)]/70 p-3.5">
            <h3 className="font-mono text-[11px] font-bold tracking-wider text-[var(--accent-primary)] uppercase">
              Mixer &amp; Stock FX
            </h3>
            <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
              <li>
                <strong className="text-[var(--text-primary)]">Insert Routing:</strong>{" "}
                Assign any Channel Rack row (<code className="font-mono text-[11px]">--</code> Master or{" "}
                <code className="font-mono text-[11px]">1</code>–<code className="font-mono text-[11px]">12</code>) to a dedicated Mixer insert with fader, pan, Mute/Solo, and live peak meters.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">6 Stock Plugins:</strong>{" "}
                Stack up to 4 FX slots per insert (and Master): <strong className="text-[var(--text-primary)]">Prism EQ</strong>,{" "}
                <strong className="text-[var(--text-primary)]">Limiter / Comp</strong>,{" "}
                <strong className="text-[var(--text-primary)]">Prism Delay</strong>,{" "}
                <strong className="text-[var(--text-primary)]">Prism Reverb</strong>,{" "}
                <strong className="text-[var(--text-primary)]">Soft Clipper</strong>, and BPM-synced{" "}
                <strong className="text-[var(--text-primary)]">PrismBeat</strong> (Half-Time, Reverse, Tape Stop, Pump, Gate, Stutter).
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Hardware Controls:</strong>{" "}
                Drag the 3 colored nodes directly on the Prism EQ graph. Drag rotary knobs vertically to adjust, hold{" "}
                <code className="font-mono text-[11px]">Shift</code> for fine-tuning, or{" "}
                <strong className="text-[var(--text-primary)]">double-click</strong> any knob to reset to default.
              </li>
            </ul>
          </section>

          {/* 4. Sounds, Visualizer & Themes */}
          <section className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)]/70 p-3.5">
            <h3 className="font-mono text-[11px] font-bold tracking-wider text-[var(--accent-primary)] uppercase">
              Sounds, Visualizer &amp; Themes
            </h3>
            <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
              <li>
                <strong className="text-[var(--text-primary)]">Channel Rack:</strong>{" "}
                Channels are isolated per pattern and can be dragged to reorder.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Hybrid Instrument Library:</strong>{" "}
                Audition sounds directly in the categorized picker and mix instant procedural synths with{" "}
                <code className="font-mono text-[11px] font-semibold text-[var(--accent-primary)]">Sampled</code> acoustic and orchestral instruments.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Visualizer:</strong>{" "}
                Switch between 4 Prism shader presets (<strong className="text-[var(--text-primary)]">Prism Refraction</strong>,{" "}
                <strong className="text-[var(--text-primary)]">Prism Tunnel</strong>,{" "}
                <strong className="text-[var(--text-primary)]">Crystal Lattice</strong>,{" "}
                <strong className="text-[var(--text-primary)]">Prism Pulse</strong>) with 6 audio-reactive sliders,{" "}
                <code className="font-mono text-[11px]">Hide HUD</code>, and{" "}
                <code className="font-mono text-[11px]">Fullscreen</code>.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Themes:</strong>{" "}
                Switch between <strong className="text-[var(--text-primary)]">Obsidian</strong>,{" "}
                <strong className="text-[var(--text-primary)]">Analog</strong>,{" "}
                <strong className="text-[var(--text-primary)]">Midnight</strong>, and{" "}
                <strong className="text-[var(--text-primary)]">Light</strong> from the header swatch picker.
              </li>
            </ul>
          </section>

          {/* 5. Vocal Booth */}
          <section className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)]/70 p-3.5">
            <h3 className="font-mono text-[11px] font-bold tracking-wider text-[var(--accent-primary)] uppercase">
              Vocal Booth
            </h3>
            <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
              <li>
                <strong className="text-[var(--text-primary)]">Synced Capture:</strong>{" "}
                Start from the Voice sidebar; auto-starts at step 1 and auto-stops with a{" "}
                <code className="font-mono text-[11px]">+1.0s</code> tail grace buffer.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Clean Mic Toggle:</strong>{" "}
                Keep Headphones / Clean Mic on to bypass browser voice DSP and reduce latency.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Take Editor:</strong>{" "}
                Standalone Play/Pause &amp; timer with trim, gain, reverb, reverse, speed/pitch, and filter controls.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Song Grid Placement:</strong>{" "}
                Click <em>Place on Song Grid</em> to brush takes onto Song tracks; unplaced takes stay editor-only.
              </li>
            </ul>
          </section>

          {/* 6. Collaboration & Sharing */}
          <section className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)]/70 p-3.5">
            <h3 className="font-mono text-[11px] font-bold tracking-wider text-[var(--accent-primary)] uppercase">
              Collaboration &amp; Sharing
            </h3>
            <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
              <li>
                <strong className="text-[var(--text-primary)]">Live Room Sync:</strong>{" "}
                Share the Studio URL to jam together in real time across patterns, notes, Mixer FX, and Song Grid.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Share Preview Links:</strong>{" "}
                Generate read-only <code className="font-mono text-[11px]">/share/[id]</code> song previews with optional toggles to include a live studio invite link or allow listeners to export (<code className="font-mono text-[11px]">.wav</code> / <code className="font-mono text-[11px]">.json</code>).
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Pattern Soft-Locks:</strong>{" "}
                Active collaborators are shown in the sidebar so everyone can coordinate edits cleanly.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">Chat &amp; Push-to-Talk:</strong>{" "}
                Switch between Chat and Voice tabs in the right sidebar to message or hold PTT to talk over WebRTC.
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
