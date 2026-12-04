# Prism

**A real-time collaborative music studio and audio-reactive WebGL2 visualizer in the browser.**

Sequence drum grooves and melodic parts on a Channel Rack and 2-octave Piano Roll, arrange multi-bar patterns on a Song Grid, and collaborate live in shared Studio sessions with synced WebGL2 shaders, studio chat, and Push-to-Talk voice—all powered by zero-sample procedural synthesis in the browser.

> **Status:** v1 Live in Production  
> **Live App:** [https://prism-daw.vercel.app](https://prism-daw.vercel.app)

---

## Key Features

- **Zero-Sample Procedural Audio Engine:** Synthesizes 6 instruments mathematically in the browser using the Web Audio API—percussion (Kick 808, Snare Clap, Closed Hat) plus melodic voices (Mono Synth lead, 2-operator FM Electric Piano, and cached Karplus-Strong plucked guitar)—complete with a shared stereo `ConvolverNode` reverb send bus and 1-click `.wav` export via `OfflineAudioContext`.
- **Multi-Bar Sequencing & Piano Roll:** Build 1-to-8 bar patterns (16–128 steps) on a Channel Rack with inline melodic previews, edit notes on a 2-octave Piano Roll with drag-to-resize, pattern-scoped ghost notes, and musical scale shading, and arrange clips across an auto-expanding Song Grid (up to 256 bars).
- **Audio-Reactive WebGL2 Visualizer:** Streams real-time FFT frequency bands (bass, mid, treble) with perceptual gain tilt and asymmetric attack/release smoothing into 4 compiled GLSL shader presets (*Prism Wave*, *Neon Tunnel*, *Plasma Grid*, *Void Pulse*) at 60fps+ without triggering React re-renders.
- **Real-Time Collaborative Studio Sessions:** Instant session creation and shareable `/studio/[roomId]` invite links with live presence, pattern soft-locking, studio text chat, and role-based permissions (`Host`, `Producer`, `Viewer`).
- **Push-to-Talk WebRTC Voice + TURN Relay:** Low-latency peer-to-peer WebRTC voice chat with live microphone input metering, touch-safe mobile PTT controls, WebSocket signaling over Durable Objects, and short-lived **Cloudflare Realtime TURN** credentials for reliable NAT traversal across mobile/cellular networks.
- **Cloud Project Snapshots & Studio Themes:** Save and load studio snapshots to PostgreSQL (Neon + Drizzle ORM) and switch live visual themes across the landing page and studio workspace.

---

## System Architecture

```mermaid
graph LR
    Client["Browser (Next.js + Web Audio + WebGL2)"]
    Worker["Cloudflare Workers + Durable Objects"]
    API["Next.js API (Vercel)"]
    DB["PostgreSQL (Neon + Drizzle)"]
    TURN["Cloudflare Realtime TURN"]

    Client -- "WebSockets (Diffs, Chat, Presence, WebRTC Signaling)" --> Worker
    Client -- "REST (Project Snapshots, TURN Credentials)" --> API
    API --> DB
    API -- "Short-Lived ICE Credentials" --> TURN
    Client <-. "WebRTC Voice (P2P / TURN Relay)" .-> Client
```

### Engineering Highlights

- **Zero-Drift Audio Scheduling:** Uses a 25ms JavaScript lookahead loop scheduling note events ~100ms ahead on the hardware `AudioContext.currentTime` clock rather than relying on main-thread timers (see [`docs/adr/001-lookahead-audio-scheduler.md`](./docs/adr/001-lookahead-audio-scheduler.md)).
- **Decoupled 60fps Render Loop:** FFT frequency bands and HUD telemetry read directly inside `requestAnimationFrame` via mutable refs, keeping the React component tree completely isolated from audio and shader frame loops.
- **Authoritative Durable Object Sync:** Each studio session runs on a single-threaded Cloudflare Durable Object (`JamRoomDO`) with WebSocket hibernation, monotonic `seq` ordering, echo-loop filtering, and automatic lock/presence cleanup on disconnect.
- **Shared Audio Graph for Live & Offline Bounce:** `SynthEngine` targets `BaseAudioContext`, allowing the exact same synthesis and reverb graph to drive live playback and faster-than-real-time `.wav` rendering.

---

## Tech Stack

- **Monorepo:** `pnpm` workspaces (`apps/web`, `apps/realtime`, `packages/shared`)
- **Frontend & API:** Next.js 16 (App Router), React 19, TypeScript (strict), Tailwind CSS v4, Zustand
- **Persistence:** PostgreSQL (Neon) + Drizzle ORM
- **Realtime & Voice:** Cloudflare Workers, Durable Objects (WebSocket Hibernation API), WebRTC + Cloudflare Realtime TURN
- **Quality & Testing:** Vitest, ESLint, Prettier, GitHub Actions CI

---

## Getting Started

```bash
# 1. Start local PostgreSQL 16 (or configure a Neon connection string)
docker compose up -d

# 2. Copy environment templates and configure local variables
cp .env.example .env
# Key variables:
# - DATABASE_URL (PostgreSQL / Neon)
# - NEXT_PUBLIC_REALTIME_URL (e.g., ws://127.0.0.1:8788 locally)
# - TURN_KEY_ID & TURN_KEY_API_TOKEN (optional; falls back to Google STUN if omitted)

# 3. Install workspace dependencies
pnpm install

# 4. Run database migrations, checks, and dev servers
pnpm --filter @prismdaw/web db:push
pnpm typecheck && pnpm lint && pnpm test
pnpm dev
```
