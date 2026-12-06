"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { createStudioSessionPath } from "@/components/daw/StartSessionButton";
import { FeedbackModal } from "@/components/daw/FeedbackModal";
import { ThemeSelect } from "@/components/daw/ThemeSelect";
import {
  PrismaticStageCanvas,
  type SpectrumBand,
  type SpectrumPulseState,
} from "@/components/landing/PrismaticStageCanvas";
import { SynthEngine, midiToFrequency } from "@/audio/synthEngine";
import { confirmSessionIdentity, getOrCreateSessionIdentity } from "@/realtime/sessionIdentity";

interface AuditionPill {
  id: string;
  label: string;
  band: SpectrumBand;
  dotColor: string;
  play: (synth: SynthEngine, now: number) => void;
}

const AUDITION_PILLS: readonly AuditionPill[] = [
  {
    id: "sub-bass",
    label: "Sub Bass",
    band: "low",
    dotColor: "#10b981",
    play: (synth, now) => {
      synth.triggerBass("sub-bass", now, midiToFrequency(36), 0.65, 0.9, 0.35);
    },
  },
  {
    id: "acid-bass",
    label: "Acid Bass",
    band: "low",
    dotColor: "#84cc16",
    play: (synth, now) => {
      synth.triggerBass("acid-bass", now, midiToFrequency(36), 0.18, 0.85, 0.35);
      synth.triggerBass("acid-bass", now + 0.16, midiToFrequency(43), 0.22, 0.92, 0.38);
    },
  },
  {
    id: "electric-piano",
    label: "Electric Piano",
    band: "mid",
    dotColor: "#7dd3fc",
    play: (synth, now) => {
      // Warm Cmaj9 voicing
      const chord = [60, 64, 67, 71];
      chord.forEach((midi, idx) => {
        synth.triggerMelodic(
          "electric-piano",
          now + idx * 0.025,
          midiToFrequency(midi),
          0.75,
          0.62,
          0.42,
        );
      });
    },
  },
  {
    id: "clavinet",
    label: "Clavinet",
    band: "mid",
    dotColor: "#fbbf24",
    play: (synth, now) => {
      synth.triggerMelodic("clavinet", now, midiToFrequency(55), 0.18, 0.82, 0.35);
      synth.triggerMelodic("clavinet", now + 0.13, midiToFrequency(58), 0.2, 0.86, 0.35);
      synth.triggerMelodic("clavinet", now + 0.26, midiToFrequency(60), 0.28, 0.88, 0.38);
    },
  },
  {
    id: "clean-guitar",
    label: "Clean Guitar",
    band: "mid",
    dotColor: "#fdba74",
    play: (synth, now) => {
      // Strummed Am7 chord
      const notes = [57, 60, 64, 67];
      notes.forEach((midi, idx) => {
        synth.triggerMelodic(
          "clean-guitar",
          now + idx * 0.032,
          midiToFrequency(midi),
          0.7,
          0.65,
          0.42,
        );
      });
    },
  },
  {
    id: "poly-pad",
    label: "Poly Pad",
    band: "mid",
    dotColor: "#818cf8",
    play: (synth, now) => {
      // Lush atmospheric Cmaj7 pad wash
      const chord = [60, 64, 67, 71];
      chord.forEach((midi) => {
        synth.triggerMelodic("poly-pad", now, midiToFrequency(midi), 0.95, 0.56, 0.45);
      });
    },
  },
  {
    id: "synth-lead",
    label: "Synth Lead",
    band: "high",
    dotColor: "#e879f9",
    play: (synth, now) => {
      synth.triggerMelodic("synth-lead", now, midiToFrequency(67), 0.22, 0.78, 0.44);
      synth.triggerMelodic("synth-lead", now + 0.2, midiToFrequency(72), 0.42, 0.82, 0.45);
    },
  },
  {
    id: "arp-pluck",
    label: "Arp Pluck",
    band: "high",
    dotColor: "#22d3ee",
    play: (synth, now) => {
      const arp = [64, 67, 71, 76];
      arp.forEach((midi, idx) => {
        synth.triggerMelodic(
          "arp-pluck",
          now + idx * 0.095,
          midiToFrequency(midi),
          0.16,
          0.78,
          0.42,
        );
      });
    },
  },
  {
    id: "open-hat",
    label: "Open Hat",
    band: "high",
    dotColor: "#fde047",
    play: (synth, now) => {
      synth.triggerPercussion("open-hat", now, 0.82, 0.38);
    },
  },
];

const ARCHITECTURE_SPECS = [
  {
    title: "23 Procedural Voices",
    detail:
      "Zero-sample Web Audio synthesis across 7 melodic bass engines, 8 percussion drums, and 8 melodic keyboards, guitars, pads, and leads — all with shared stereo convolution reverb.",
  },
  {
    title: "25ms Lookahead Clock & Lossless Export",
    detail:
      "Hardware-scheduled Web Audio lookahead clock for jitter-free multi-bar Channel Rack & Piano Roll playback, plus OfflineAudioContext 16/24-bit PCM .wav bounce.",
  },
  {
    title: "Multiplayer Sync & Push-to-Talk Voice",
    detail:
      "Cloudflare Durable Objects WebSocket rooms with monotonic sequence ordering, role-based Producer/Viewer links, and peer-to-peer WebRTC Push-to-Talk over Cloudflare TURN.",
  },
  {
    title: "Cold Snapshots & Audio-Reactive Shaders",
    detail:
      "PostgreSQL (Neon) project snapshot persistence and 60fps WebGL2 shaders driven by zero-allocation AnalyserNode frequency bands. Vocal Booth recording planned for v1.5.",
  },
] as const;

function parseStudioTarget(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  try {
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      const url = new URL(trimmed);
      const match = url.pathname.match(/\/(?:studio|room)\/([^/?#]+)/);
      if (match?.[1]) {
        return `/studio/${encodeURIComponent(decodeURIComponent(match[1]))}${url.search}`;
      }
    }
  } catch {
    // Fall through to path/code parsing
  }

  const pathMatch = trimmed.match(/^(?:\/)?(?:studio|room)\/([^/?#]+)(\?.*)?$/);
  if (pathMatch?.[1]) {
    return `/studio/${encodeURIComponent(decodeURIComponent(pathMatch[1]))}${pathMatch[2] ?? ""}`;
  }

  return `/studio/${encodeURIComponent(trimmed)}`;
}

export function LandingSoundstage() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [isLaunching, setIsLaunching] = useState(false);

  const [showJoinInput, setShowJoinInput] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [isJoining, setIsJoining] = useState(false);

  const [activePillId, setActivePillId] = useState<string | null>(null);
  const [isStarterGroovePlaying, setIsStarterGroovePlaying] = useState(false);
  const [isSpecsOpen, setIsSpecsOpen] = useState(false);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);

  const pulseRef = useRef<SpectrumPulseState>({ low: 0, mid: 0, high: 0 });
  const audioCtxRef = useRef<AudioContext | null>(null);
  const synthRef = useRef<SynthEngine | null>(null);
  const activePillTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const grooveTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const grooveStepRef = useRef(0);

  // Hydrate saved/generated session identity safely after mount to avoid SSR hydration mismatch
  useEffect(() => {
    const identity = getOrCreateSessionIdentity();
    const frameId = window.requestAnimationFrame(() => {
      setDisplayName(identity.displayName);
    });
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, []);

  // Clean up preview audio context, starter groove & pill highlight timer on unmount
  useEffect(() => {
    return () => {
      if (grooveTimerRef.current !== null) {
        clearInterval(grooveTimerRef.current);
        grooveTimerRef.current = null;
      }
      if (activePillTimerRef.current !== null) {
        clearTimeout(activePillTimerRef.current);
      }
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => { });
        audioCtxRef.current = null;
      }
      synthRef.current = null;
    };
  }, []);

  const handleStartStudio = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isLaunching) return;
    setIsLaunching(true);
    router.push(createStudioSessionPath(displayName));
  };

  const handleJoinRoom = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isJoining) return;
    const target = parseStudioTarget(joinCode);
    if (!target) return;
    setIsJoining(true);
    confirmSessionIdentity(displayName);
    router.push(target);
  };

  const handleAuditionPill = async (pill: AuditionPill) => {
    // Immediately pulse the corresponding frequency band on the prismatic canvas
    pulseRef.current[pill.band] = 1.0;

    setActivePillId(pill.id);
    if (activePillTimerRef.current !== null) {
      clearTimeout(activePillTimerRef.current);
    }
    activePillTimerRef.current = setTimeout(() => {
      setActivePillId((current) => (current === pill.id ? null : current));
    }, 450);

    if (typeof window === "undefined") return;

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new AudioCtx();
        synthRef.current = new SynthEngine(audioCtxRef.current);
      }

      const ctx = audioCtxRef.current;
      const synth = synthRef.current;
      if (!ctx || !synth) return;

      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      console.log("[Audition]", pill.id, { state: ctx.state, currentTime: ctx.currentTime });
      pill.play(synth, ctx.currentTime + 0.02);
    } catch (err) {
      console.error("[Audition error]", pill.id, err);
    }
  };

  const stopStarterGroove = () => {
    if (grooveTimerRef.current !== null) {
      clearInterval(grooveTimerRef.current);
      grooveTimerRef.current = null;
    }
    grooveStepRef.current = 0;
    setIsStarterGroovePlaying(false);
  };

  const handleToggleStarterGroove = async () => {
    if (isStarterGroovePlaying) {
      stopStarterGroove();
      return;
    }

    if (typeof window === "undefined") return;

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new AudioCtx();
        synthRef.current = new SynthEngine(audioCtxRef.current);
      }

      const ctx = audioCtxRef.current;
      const synth = synthRef.current;
      if (!ctx || !synth) return;

      if (ctx.state === "suspended") {
        await ctx.resume();
      }

      grooveStepRef.current = 0;
      setIsStarterGroovePlaying(true);

      const triggerGrooveStep = () => {
        const step = grooveStepRef.current % 16;
        const t = ctx.currentTime + 0.02;

        if (step === 0 || step === 6 || step === 10) {
          synth.triggerKick(t, 0.9, 0.04);
          pulseRef.current.low = 1.0;
        }
        if (step === 4 || step === 12) {
          synth.triggerSnare(t, 0.8, 0.14);
          pulseRef.current.mid = 0.85;
        }
        if (step % 2 === 0) {
          synth.triggerHiHat(t, step % 4 === 2 ? 0.55 : 0.35, 0.05);
          pulseRef.current.high = Math.max(pulseRef.current.high, 0.65);
        }
        if (step === 0 || step === 8) {
          const chord = step === 0 ? [261.63, 311.13, 392.0] : [233.08, 293.66, 349.23];
          for (const freq of chord) {
            synth.triggerPiano(t, freq, 0.5, 0.35, 0.25);
          }
          pulseRef.current.mid = 0.95;
        }

        grooveStepRef.current += 1;
      };

      triggerGrooveStep();
      grooveTimerRef.current = setInterval(triggerGrooveStep, 125); // 120 BPM 16th-note groove
    } catch (err) {
      console.error("[Starter groove error]", err);
      stopStarterGroove();
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Full-bleed Interactive Prismatic Light Stage */}
      <PrismaticStageCanvas pulseRef={pulseRef} />

      {/* Minimal Top Bar: Wordmark left, Theme Picker right */}
      <header className="relative z-20 w-full border-b border-[var(--border-subtle)] bg-[var(--bg-surface-translucent)] backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-3">
          <div className="flex items-center">
            <Image
              src="/prism-logo.svg"
              alt="Prism Studio"
              width={128}
              height={32}
              priority
              className="h-8 w-auto shrink-0 object-contain"
            />
          </div>

          <ThemeSelect />
        </div>
      </header>

      {/* Centerpiece Soundstage */}
      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center px-5 py-12 text-center sm:py-16">
        <div className="relative flex w-full max-w-3xl flex-col items-center gap-6 px-2 py-4 sm:px-6 sm:py-6">
          {/* Oversized feathered radial scrim — no box edge, seamless falloff into light rays */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-20 -inset-y-16 -z-10"
            style={{
              background:
                "radial-gradient(ellipse 68% 62% at 50% 48%, color-mix(in srgb, var(--bg-canvas) 82%, transparent) 0%, color-mix(in srgb, var(--bg-canvas) 52%, transparent) 44%, color-mix(in srgb, var(--bg-canvas) 16%, transparent) 70%, transparent 100%)",
            }}
          />

          {/* Eyebrow */}
          <p className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-translucent)] px-3.5 py-1 font-mono text-[11px] font-semibold tracking-[0.2em] text-[var(--accent-primary)] uppercase backdrop-blur-md">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: "var(--accent-primary)" }}
              aria-hidden="true"
            />
            COLLABORATIVE BROWSER STUDIO
          </p>

          {/* Editorial Headline (Audiowide) */}
          <h1 className="font-display text-3xl leading-[1.12] font-normal tracking-[-0.01em] text-[var(--text-primary)] sm:text-5xl sm:leading-[1.12]">
            Refract sound. Produce live in the browser.
          </h1>

          {/* Concise Two-Line Subcopy (Space Grotesk) */}
          <p className="max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
            23 procedural voices, multiplayer Piano Roll &amp; Channel Rack, Push-to-Talk voice,
            and lossless <code className="font-mono text-[var(--text-primary)]">.wav</code> export
            — zero installs, instant live sessions.{" "}
          </p>

          {/* Hardware-Style Floating Session Dock */}
          <div className="mt-2 w-full max-w-xl">
            <form
              onSubmit={handleStartStudio}
              className="flex flex-col gap-2.5 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface-translucent)] p-2.5 shadow-2xl backdrop-blur-xl sm:flex-row sm:items-center sm:p-2"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-2 focus-within:border-[var(--accent-primary)]">
                <label
                  htmlFor="session-dock-display-name"
                  className="shrink-0 font-mono text-[10px] font-bold tracking-wider text-[var(--text-muted)] uppercase"
                >
                  ID
                </label>
                <input
                  id="session-dock-display-name"
                  type="text"
                  maxLength={32}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Producer-xxxx"
                  aria-label="Display Name"
                  className="min-w-0 flex-1 bg-transparent text-sm font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={isLaunching}
                style={{
                  backgroundColor: "var(--accent-primary)",
                  color: "var(--accent-primary-contrast)",
                  boxShadow: "0 0 22px var(--accent-glow)",
                }}
                className="font-display inline-flex shrink-0 items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-xs font-normal tracking-[0.06em] uppercase transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span
                  className={`h-2 w-2 rounded-full ${isLaunching ? "animate-ping" : ""}`}
                  style={{ backgroundColor: "var(--accent-play)" }}
                  aria-hidden="true"
                />
                <span>{isLaunching ? "LAUNCHING..." : "START STUDIO"}</span>
              </button>
            </form>

            {/* Compact Secondary Join-via-Code/Link Control */}
            <div className="mt-2.5 flex flex-col items-center">
              {!showJoinInput ? (
                <button
                  type="button"
                  onClick={() => setShowJoinInput(true)}
                  className="font-mono text-[11px] text-[var(--text-muted)] underline-offset-4 transition hover:text-[var(--text-primary)] hover:underline"
                >
                  Join via studio code or invite link
                </button>
              ) : (
                <form
                  onSubmit={handleJoinRoom}
                  className="flex w-full max-w-md items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-translucent)] p-1.5 backdrop-blur-md"
                >
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    placeholder="Paste studio code (e.g. jam-a1b2c3) or link"
                    aria-label="Studio code or invite link"
                    autoFocus
                    className="min-w-0 flex-1 bg-transparent px-2.5 py-1 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isJoining || !joinCode.trim()}
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-control)] px-3 py-1 font-mono text-[11px] font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] disabled:opacity-50"
                  >
                    {isJoining ? "..." : "Join"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowJoinInput(false);
                      setJoinCode("");
                    }}
                    aria-label="Cancel joining by code"
                    className="rounded-lg px-2 py-1 font-mono text-[11px] text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
                  >
                    &times;
                  </button>
                </form>
              )}
            </div>
          </div>

        </div>

        {/* Interactive Instrument Audition Pills & Starter Beat Preview */}
        <div className="mt-4 flex w-full max-w-5xl flex-col items-center gap-2.5">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="font-mono text-[10px] font-semibold tracking-[0.18em] text-[var(--text-muted)] uppercase">
              Tap a voice or preview a starter beat
            </span>
            <button
              type="button"
              onClick={() => void handleToggleStarterGroove()}
              aria-pressed={isStarterGroovePlaying}
              style={
                isStarterGroovePlaying
                  ? {
                      borderColor: "var(--accent-play)",
                      color: "var(--accent-play)",
                    }
                  : undefined
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface-translucent)] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-primary)] backdrop-blur-md transition hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
            >
              <span aria-hidden="true">{isStarterGroovePlaying ? "■" : "▶"}</span>
              <span>{isStarterGroovePlaying ? "Stop Starter Beat" : "Play Starter Beat"}</span>
            </button>
          </div>
          <div
            role="group"
            aria-label="Audition procedural studio instruments"
            className="flex flex-wrap items-center justify-center gap-2"
          >
            {AUDITION_PILLS.map((pill) => {
              const isActive = activePillId === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => void handleAuditionPill(pill)}
                  style={
                    isActive
                      ? {
                        borderColor: pill.dotColor,
                        boxShadow: `0 0 14px ${pill.dotColor}55`,
                      }
                      : undefined
                  }
                  className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium backdrop-blur-md transition active:scale-95 ${isActive
                    ? "bg-[var(--bg-surface-elevated)] text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface-translucent)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full transition-transform ${isActive ? "scale-125" : ""
                      }`}
                    style={{ backgroundColor: pill.dotColor }}
                    aria-hidden="true"
                  />
                  <span>{pill.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </main>

      {/* Minimal Single-Row Footer */}
      <footer className="relative z-10 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-translucent)] backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs text-[var(--text-muted)]">
          <div className="flex items-center gap-2.5">
            <Image
              src="/prism-logo.svg"
              alt="Prism"
              width={80}
              height={20}
              className="h-5 w-auto shrink-0 object-contain"
            />
            <span className="hidden sm:inline">Refraction &amp; Frequency</span>
          </div>

          <div className="flex items-center gap-4">
            <span className="hidden font-mono text-[11px] md:inline">
              &copy; 2026 Prism Digital Studios
            </span>
            <button
              type="button"
              onClick={() => setIsFeedbackOpen(true)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              Send Feedback
            </button>
            <button
              type="button"
              onClick={() => setIsSpecsOpen(true)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              Architecture &amp; Specs
            </button>
          </div>
        </div>
      </footer>

      {/* Collapsible Architecture & Specs Modal */}
      {isSpecsOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Prism Architecture and Specifications"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={() => setIsSpecsOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-5 text-left text-[var(--text-primary)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
              <div>
                <h2 className="font-mono text-xs font-bold tracking-wider text-[var(--accent-primary)] uppercase">
                  Architecture &amp; Specs
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Prism Collaborative Browser Music Studio
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsSpecsOpen(false)}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
              >
                Close
              </button>
            </div>

            <div className="mt-4 space-y-3">
              {ARCHITECTURE_SPECS.map((spec) => (
                <div
                  key={spec.title}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-control)] p-3"
                >
                  <h3 className="text-xs font-bold text-[var(--text-primary)]">{spec.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                    {spec.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      <FeedbackModal
        isOpen={isFeedbackOpen}
        onClose={() => setIsFeedbackOpen(false)}
      />
    </div>
  );
}
