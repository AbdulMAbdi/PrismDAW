"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PrismLogo } from "@/components/PrismLogo";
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

interface AuditionVoice {
  id: string;
  label: string;
  band: SpectrumBand;
  dotColor: string;
  play: (synth: SynthEngine, now: number) => void;
}

const CURATED_VOICES: readonly AuditionVoice[] = [
  {
    id: "sub-bass",
    label: "Sub Bass",
    band: "low",
    dotColor: "#10b981",
    play: (synth, now) => {
      synth.triggerBass("sub-bass", now, midiToFrequency(36), 0.65, 0.9, 0.25);
    },
  },
  {
    id: "electric-piano",
    label: "Electric Piano",
    band: "mid",
    dotColor: "#7dd3fc",
    play: (synth, now) => {
      const chord = [60, 64, 67, 71];
      chord.forEach((midi, idx) => {
        synth.triggerMelodic(
          "electric-piano",
          now + idx * 0.025,
          midiToFrequency(midi),
          0.75,
          0.78,
          0.35,
        );
      });
    },
  },
  {
    id: "clean-guitar",
    label: "Clean Guitar",
    band: "mid",
    dotColor: "#fdba74",
    play: (synth, now) => {
      const notes = [57, 60, 64, 67];
      notes.forEach((midi, idx) => {
        synth.triggerMelodic(
          "clean-guitar",
          now + idx * 0.032,
          midiToFrequency(midi),
          0.7,
          0.82,
          0.35,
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
      const chord = [60, 64, 67, 71];
      chord.forEach((midi) => {
        synth.triggerMelodic("poly-pad", now, midiToFrequency(midi), 0.95, 0.72, 0.4);
      });
    },
  },
  {
    id: "synth-lead",
    label: "Synth Lead",
    band: "high",
    dotColor: "#e879f9",
    play: (synth, now) => {
      synth.triggerMelodic("synth-lead", now, midiToFrequency(67), 0.22, 0.8, 0.35);
      synth.triggerMelodic("synth-lead", now + 0.2, midiToFrequency(72), 0.42, 0.85, 0.38);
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
          0.82,
          0.35,
        );
      });
    },
  },
];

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
  const [isLaunching, setIsLaunching] = useState(false);

  const [showJoinInput, setShowJoinInput] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [isJoining, setIsJoining] = useState(false);

  const [activeVoiceId, setActiveVoiceId] = useState<string | null>(null);
  const [isStarterGroovePlaying, setIsStarterGroovePlaying] = useState(false);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);

  const pulseRef = useRef<SpectrumPulseState>({ low: 0, mid: 0, high: 0 });
  const audioCtxRef = useRef<AudioContext | null>(null);
  const synthRef = useRef<SynthEngine | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const activeVoiceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const grooveTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const grooveStepRef = useRef(0);

  // Clean up preview audio context, starter groove & highlight timer on unmount
  useEffect(() => {
    return () => {
      if (grooveTimerRef.current !== null) {
        clearInterval(grooveTimerRef.current);
        grooveTimerRef.current = null;
      }
      if (activeVoiceTimerRef.current !== null) {
        clearTimeout(activeVoiceTimerRef.current);
      }
      analyserRef.current = null;
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      synthRef.current = null;
    };
  }, []);

  const ensureLandingAudioEngine = async (): Promise<{
    ctx: AudioContext;
    synth: SynthEngine;
  } | null> => {
    if (typeof window === "undefined") return null;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
      const nextCtx = new AudioCtx();
      const nextSynth = new SynthEngine(nextCtx);
      audioCtxRef.current = nextCtx;
      synthRef.current = nextSynth;
      analyserRef.current = nextSynth.analyser;
    }

    const ctx = audioCtxRef.current;
    const synth = synthRef.current;
    if (!ctx || !synth) return null;

    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    return { ctx, synth };
  };

  const handleLaunchStudio = () => {
    if (isLaunching) return;
    setIsLaunching(true);
    const identity = getOrCreateSessionIdentity();
    router.push(createStudioSessionPath(identity.displayName));
  };

  const handleJoinRoom = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isJoining) return;
    const target = parseStudioTarget(joinCode);
    if (!target) return;
    setIsJoining(true);
    const identity = getOrCreateSessionIdentity();
    confirmSessionIdentity(identity.displayName);
    router.push(target);
  };

  const handleAuditionVoice = async (voice: AuditionVoice) => {
    pulseRef.current[voice.band] = 0.85;
    setActiveVoiceId(voice.id);
    if (activeVoiceTimerRef.current !== null) {
      clearTimeout(activeVoiceTimerRef.current);
    }
    activeVoiceTimerRef.current = setTimeout(() => {
      setActiveVoiceId((current) => (current === voice.id ? null : current));
    }, 450);

    try {
      const engine = await ensureLandingAudioEngine();
      if (!engine) return;
      voice.play(engine.synth, engine.ctx.currentTime + 0.02);
    } catch (err) {
      console.error("[Audition error]", voice.id, err);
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

    try {
      const engine = await ensureLandingAudioEngine();
      if (!engine) return;
      const { ctx, synth } = engine;

      grooveStepRef.current = 0;
      setIsStarterGroovePlaying(true);

      const triggerGrooveStep = () => {
        const step = grooveStepRef.current % 16;
        const t = ctx.currentTime + 0.02;

        if (step === 0 || step === 6 || step === 10) {
          synth.triggerKick(t, 0.9, 0.04);
          pulseRef.current.low = 0.95;
        }
        if (step === 4 || step === 12) {
          synth.triggerSnare(t, 0.8, 0.14);
          pulseRef.current.mid = 0.8;
        }
        if (step % 2 === 0) {
          synth.triggerHiHat(t, step % 4 === 2 ? 0.55 : 0.35, 0.05);
          pulseRef.current.high = Math.max(pulseRef.current.high, 0.55);
        }
        if (step === 0 || step === 8) {
          const chord = step === 0 ? [261.63, 311.13, 392.0] : [233.08, 293.66, 349.23];
          for (const freq of chord) {
            synth.triggerMelodic("electric-piano", t, freq, 0.5, 0.65, 0.25);
          }
          pulseRef.current.mid = 0.9;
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
      {/* Full-bleed Interactive Audio-Reactive Prismatic Light Stage */}
      <PrismaticStageCanvas pulseRef={pulseRef} analyserRef={analyserRef} />

      {/* Centered Icon-Only Navbar: Dead-center Prism mark, Theme Picker right */}
      <header className="relative z-20 w-full border-b border-[var(--border-subtle)] bg-[var(--bg-surface-translucent)] backdrop-blur-md">
        <div className="mx-auto grid w-full max-w-6xl grid-cols-3 items-center px-5 py-3">
          <div aria-hidden="true" />
          <div className="flex justify-center">
            <PrismLogo size="md" showWordmark={false} />
          </div>
          <div className="flex justify-end">
            <ThemeSelect />
          </div>
        </div>
      </header>

      {/* Centerpiece Hero — positioned with breathing room below the prism convergence point */}
      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center px-5 pt-14 pb-10 text-center sm:pt-20 sm:pb-12">
        <div className="relative flex w-full max-w-2xl flex-col items-center gap-5 px-2 py-4 sm:px-6">
          {/* Soft feathered radial scrim for effortless text contrast across all themes */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-20 -inset-y-14 -z-10"
            style={{
              background:
                "radial-gradient(ellipse 68% 62% at 50% 50%, color-mix(in srgb, var(--bg-canvas) 84%, transparent) 0%, color-mix(in srgb, var(--bg-canvas) 54%, transparent) 46%, color-mix(in srgb, var(--bg-canvas) 14%, transparent) 72%, transparent 100%)",
            }}
          />

          {/* Enlarged Hero Brand Lockup with Bare Prism Triangle Emblem Backdrop */}
          <div className="relative flex flex-col items-center justify-center py-6 sm:py-8">
            <svg
              viewBox="0 0 36 36"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-1/2 h-36 w-36 -translate-x-1/2 -translate-y-1/2 sm:h-44 sm:w-44"
            >
              <defs>
                <linearGradient
                  id="hero-lockup-prism-stroke"
                  x1="6"
                  y1="5"
                  x2="30"
                  y2="28"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.38" />
                  <stop offset="52%" stopColor="#818CF8" stopOpacity="0.34" />
                  <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.36" />
                </linearGradient>
                <linearGradient
                  id="hero-lockup-prism-fill"
                  x1="18"
                  y1="5"
                  x2="18"
                  y2="28"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.09" />
                  <stop offset="55%" stopColor="#818CF8" stopOpacity="0.05" />
                  <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.07" />
                </linearGradient>
              </defs>
              <path
                d="M18 5L30 28H6L18 5Z"
                fill="url(#hero-lockup-prism-fill)"
                stroke="url(#hero-lockup-prism-stroke)"
                strokeWidth="0.95"
                strokeLinejoin="round"
              />
            </svg>

            <div className="relative z-10 flex flex-col items-center gap-2">
              <span className="font-display text-2xl font-semibold tracking-[0.28em] text-[var(--text-primary)] uppercase sm:text-3xl md:text-4xl">
                PRISM
              </span>
              <span
                aria-hidden="true"
                className="h-px w-12 bg-[var(--border-strong)] opacity-75"
              />
              <span className="font-mono text-xs font-medium tracking-[0.34em] text-[var(--text-muted)] uppercase sm:text-[13px]">
                BROWSER STUDIO
              </span>
            </div>
          </div>

          {/* Rebalanced Single-Line Geometric Tagline */}
          <h1 className="font-display text-2xl leading-[1.15] font-semibold tracking-tight text-[var(--text-primary)] sm:whitespace-nowrap sm:text-3xl md:text-4xl">
            Make music together.
          </h1>

          {/* Musician-First Subheadline */}
          <p className="max-w-xl text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
            Synths, drums, vocal booth, and real-time multiplayer sessions&mdash;right in your
            browser. No downloads, no accounts required.
          </p>

          {/* One-Click Primary CTA with Rotated Prism-Play Icon + Collapsible Join Link */}
          <div className="mt-2 flex w-full flex-col items-center gap-3">
            <button
              type="button"
              onClick={handleLaunchStudio}
              disabled={isLaunching}
              style={{
                backgroundColor: "var(--accent-primary)",
                color: "var(--accent-primary-contrast)",
                boxShadow: "0 0 28px var(--accent-glow)",
              }}
              className="font-display inline-flex items-center justify-center gap-2.5 rounded-full px-8 py-3.5 text-sm font-semibold tracking-tight transition hover:scale-[1.015] hover:opacity-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 sm:text-base"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 36 36"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
                className={`shrink-0 rotate-90 ${isLaunching ? "animate-pulse" : ""}`}
              >
                <path
                  d="M18 5L30 28H6L18 5Z"
                  fill="currentColor"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
              </svg>
              <span>{isLaunching ? "Opening Studio..." : "Launch Studio"}</span>
            </button>

            {!showJoinInput ? (
              <button
                type="button"
                onClick={() => setShowJoinInput(true)}
                className="text-xs font-medium text-[var(--text-muted)] underline-offset-4 transition hover:text-[var(--text-primary)] hover:underline"
              >
                Join with a studio code or invite link
              </button>
            ) : (
              <form
                onSubmit={handleJoinRoom}
                className="flex w-full max-w-md items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-translucent)] p-1.5 shadow-lg backdrop-blur-md"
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

        {/* Curated 6-Voice Interactive Soundbar + Starter Beat Toggle */}
        <div className="mt-8 w-full max-w-3xl">
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-translucent)] px-4 py-3.5 shadow-xl backdrop-blur-xl sm:px-5">
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[10px] font-semibold tracking-[0.16em] text-[var(--text-muted)] uppercase">
                Live Soundbar &middot; Tap a voice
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
                        boxShadow: "0 0 14px color-mix(in srgb, var(--accent-play) 30%, transparent)",
                      }
                    : undefined
                }
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-semibold transition ${
                  isStarterGroovePlaying
                    ? "bg-[var(--bg-surface-elevated)]"
                    : "border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                }`}
              >
                <span aria-hidden="true">{isStarterGroovePlaying ? "■" : "▶"}</span>
                <span>{isStarterGroovePlaying ? "Stop Starter Beat" : "Play Starter Beat"}</span>
              </button>
            </div>

            <div
              role="group"
              aria-label="Audition curated studio voices"
              className="flex w-full flex-wrap items-center justify-center gap-2"
            >
              {CURATED_VOICES.map((voice) => {
                const isActive = activeVoiceId === voice.id;
                return (
                  <button
                    key={voice.id}
                    type="button"
                    onClick={() => void handleAuditionVoice(voice)}
                    style={
                      isActive
                        ? {
                            borderColor: voice.dotColor,
                            boxShadow: `0 0 16px ${voice.dotColor}55`,
                          }
                        : undefined
                    }
                    className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition active:scale-95 ${
                      isActive
                        ? "bg-[var(--bg-surface-elevated)] text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-control)]/80 text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full transition-transform ${
                        isActive ? "scale-125" : ""
                      }`}
                      style={{ backgroundColor: voice.dotColor }}
                      aria-hidden="true"
                    />
                    <span>{voice.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </main>

      {/* Clean Creator-Focused Single-Row Footer */}
      <footer className="relative z-10 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-translucent)] backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs text-[var(--text-muted)]">
          <PrismLogo size="sm" />

          <div className="flex items-center gap-4">
            <span className="font-mono text-[11px]">
              &copy; 2026 Prism Digital Studios
            </span>
            <button
              type="button"
              onClick={() => setIsFeedbackOpen(true)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              Send Feedback
            </button>
          </div>
        </div>
      </footer>

      <FeedbackModal
        isOpen={isFeedbackOpen}
        onClose={() => setIsFeedbackOpen(false)}
      />
    </div>
  );
}
