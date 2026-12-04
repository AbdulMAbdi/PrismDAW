import Image from "next/image";
import { CreateRoomForm } from "@/components/daw/CreateRoomForm";
import { StartSessionButton } from "@/components/daw/StartSessionButton";
import { ThemeSelect } from "@/components/daw/ThemeSelect";

const STUDIO_SPECS = [
  "Zero-Install Web Audio",
  "25ms Lookahead Clock",
  "WebGL2 Audio Shaders",
  "16/24-bit Lossless WAV",
] as const;

const FEATURE_CARDS = [
  {
    eyebrow: "Multiplayer Engine",
    title: "Live Studio Sessions",
    description:
      "Spin up a synced studio session in one click. Share Producer or Viewer studio links with live collaborator presence, active-pattern badges, and sequence-ordered state sync.",
    accent: "var(--accent-primary)",
  },
  {
    eyebrow: "Procedural Audio",
    title: "Zero-Sample Synth & Piano Roll",
    description:
      "Compose with a 2-operator FM electric piano, Karplus-Strong plucked guitar, percussion rack, multi-bar patterns (up to 128 steps), ghost notes, scale shading, and stereo reverb.",
    accent: "var(--accent-secondary)",
  },
  {
    eyebrow: "Comms & Bounce",
    title: "Push-to-Talk Voice & Lossless WAV Export",
    description:
      "Talk live over peer-to-peer WebRTC Push-to-Talk voice, save snapshots to PostgreSQL, and bounce your pattern or full arrangement offline to studio-grade 16/24-bit .wav.",
    accent: "var(--accent-play)",
  },
] as const;

export default function HomePage() {
  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Ambient Prism & Waveform Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-0 overflow-hidden"
      >
        <div
          className="absolute -top-36 left-1/2 h-[420px] w-[760px] -translate-x-1/2 rounded-full opacity-20 blur-3xl"
          style={{
            background:
              "radial-gradient(circle at 35% 45%, var(--accent-primary), transparent 62%), radial-gradient(circle at 70% 55%, var(--accent-secondary), transparent 65%)",
          }}
        />
        <svg
          viewBox="0 0 1440 260"
          preserveAspectRatio="none"
          className="absolute right-0 bottom-0 left-0 h-56 w-full opacity-[0.07]"
        >
          <path
            d="M0 150 Q 180 60 360 145 T 720 135 T 1080 155 T 1440 115"
            fill="none"
            stroke="var(--accent-primary)"
            strokeWidth="2"
          />
          <path
            d="M0 185 Q 240 120 480 185 T 960 175 T 1440 150"
            fill="none"
            stroke="var(--accent-secondary)"
            strokeWidth="1.5"
          />
        </svg>
      </div>

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-translucent)] backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-3">
          <div className="flex items-center gap-3">
            <Image
              src="/prism-logo.svg"
              alt="Prism Studio"
              width={64}
              height={36}
              priority
              className="h-8 w-auto shrink-0 object-contain drop-shadow-[0_0_10px_rgba(56,189,248,0.28)]"
            />
            <span className="hidden rounded-full border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase sm:inline-block">
              Browser Studio
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <ThemeSelect />
            <StartSessionButton />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-14 px-5 py-12 sm:py-16">
        {/* Hero Section */}
        <section className="grid items-center gap-10 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="min-w-0 space-y-6 text-left">
            <div className="inline-flex items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 shadow-sm">
              <Image
                src="/prism-logo.svg"
                alt="Prism"
                width={64}
                height={36}
                priority
                className="h-8 w-auto shrink-0 object-contain"
              />
              <div className="h-6 w-px bg-[var(--border-strong)]" aria-hidden="true" />
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                Collaborative Browser Music Studio
              </span>
            </div>

            <h1 className="text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-5xl sm:leading-[1.1]">
              Produce, arrange, and jam live—straight from your browser.
            </h1>

            <p className="max-w-xl text-sm leading-relaxed text-[var(--text-muted)] sm:text-base">
              A zero-install collaborative production studio with procedural synths, step sequencer,
              and Piano Roll, complete with live studio sessions, audio-reactive WebGL2 shaders,
              Push-to-Talk voice, and offline lossless{" "}
              <code className="font-mono text-[var(--text-secondary)]">.wav</code> export.
            </p>

            <div className="flex flex-wrap gap-2 pt-1">
              {STUDIO_SPECS.map((spec) => (
                <span
                  key={spec}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-secondary)]"
                >
                  {spec}
                </span>
              ))}
            </div>
          </div>

          {/* Create Room Focal Card */}
          <div id="create-room" className="min-w-0">
            <div className="relative overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 shadow-xl">
              <div
                aria-hidden="true"
                className="h-1 w-full rounded-t-xl"
                style={{
                  background:
                    "linear-gradient(90deg, var(--accent-primary), var(--accent-secondary))",
                }}
              />
              <div className="space-y-4 p-5">
                <div className="space-y-1">
                  <span className="font-mono text-[10px] font-bold tracking-wider text-[var(--accent-primary)] uppercase">
                    Instant Session
                  </span>
                  <h2 className="text-lg font-bold text-[var(--text-primary)]">
                    Launch a Studio Session
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    No account or downloads required. Invite producers or viewers once inside.
                  </p>
                </div>

                <CreateRoomForm />
              </div>
            </div>
          </div>
        </section>

        {/* 3-Card Feature Highlight Grid */}
        <section aria-label="Studio highlights" className="grid gap-4 md:grid-cols-3">
          {FEATURE_CARDS.map((card) => (
            <article
              key={card.title}
              className="daw-panel flex min-w-0 flex-col gap-2.5 rounded-xl p-5"
            >
              <div className="flex items-center gap-2">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: card.accent }}
                  aria-hidden="true"
                />
                <span className="font-mono text-[10px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
                  {card.eyebrow}
                </span>
              </div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">{card.title}</h3>
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                {card.description}
              </p>
            </article>
          ))}
        </section>
      </main>

      {/* Minimal Studio Footer */}
      <footer className="relative z-10 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-4 text-xs text-[var(--text-muted)]">
          <div className="flex items-center gap-2">
            <Image
              src="/prism-logo.svg"
              alt="Prism"
              width={48}
              height={27}
              className="h-5 w-auto shrink-0 object-contain opacity-85"
            />
            <span>Prism — Collaborative Browser Music Studio</span>
          </div>
          <span className="font-mono text-[11px]">
            Web Audio API &middot; WebGL2 &middot; Cloudflare Durable Objects &middot; WebRTC
          </span>
        </div>
      </footer>
    </div>
  );
}
