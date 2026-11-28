# PrismDAW

**A real-time collaborative DAW and audio-reactive WebGL shader studio in the browser.**

Build drum and synth patterns on an FL Studio-inspired Channel Rack, arrange them on a multi-track Song Grid, and jam live with collaborators over synced WebGL shaders, room chat, and peer-to-peer voice—all running with zero server-side media processing costs.

> **Status:** Active Development (Initial architecture scaffold & CI live)  
> **Live Demo:** `<!-- TODO: Add Vercel deployment URL -->`

<!-- TODO: Replace with a 15-second demo GIF showing pattern playback + reactive shader + multiplayer cursors -->

---

## Key Features

- **FL Studio-Lite Sequencing:** Create reusable multi-instrument patterns on a 16-step Channel Rack and arrange pattern clips across a full Song Grid timeline.
- **Drift-Free Web Audio Engine:** Synthesizes drums and melodic synths natively in the browser using a hardware-clocked lookahead scheduler, with 1-click client-side `.wav` bounce via `OfflineAudioContext`.
- **Audio-Reactive WebGL Shaders:** Streams real-time FFT frequency bands (bass, mid, treble) into custom GLSL fragment shaders at 60fps without triggering React re-renders.
- **Multiplayer Jam Rooms:** Real-time state synchronization, live presence indicators, pattern-level soft locking, and workspace RBAC (`Host`, `Performer`, `Spectator`).
- **Built-In Comms:** Live room text chat alongside a Push-to-Talk **WebRTC P2P voice channel** signaled over the existing WebSocket connection.

---

## System Architecture

```mermaid
graph LR
    Client["Browser (Next.js + Web Audio + WebGL2)"]
    Worker["Cloudflare Workers + Durable Objects"]
    API["Next.js API (Vercel)"]
    DB["PostgreSQL (Neon + Drizzle)"]

    Client -- "WebSockets (Diffs, Chat, Presence, WebRTC Signaling)" --> Worker
    Client -- "REST (Auth, Projects, RBAC, Snapshots)" --> API
    Client <-. "P2P WebRTC Mesh (Voice)" .-> Client
    Worker --> API
    API --> DB
```

### Engineering Highlights

- **Zero-Drift Audio Timing:** Uses a 25ms JS lookahead loop scheduling notes ~100ms ahead on `AudioContext.currentTime` instead of `setInterval` (see [`docs/adr/001-lookahead-audio-scheduler.md`](./docs/adr/001-lookahead-audio-scheduler.md)).
- **60fps Render Isolation:** FFT audio data flows into shader uniforms via mutable refs inside `requestAnimationFrame`, keeping the React tree completely decoupled from audio/visual frame loops.
- **Zero-Egress Media Design:** Audio synthesis, shader rendering, `.wav` export, and P2P voice all execute client-side in the browser with zero server-side media egress.

---

## Tech Stack

- **Monorepo:** `pnpm` workspaces (`apps/web`, `apps/realtime`, `packages/shared`)
- **Frontend & API:** Next.js 16 (App Router), React 19, TypeScript (strict), Tailwind CSS v4, Zustand, Drizzle ORM (PostgreSQL / Neon)
- **Realtime Server:** Cloudflare Workers + Durable Objects (WebSocket Hibernation API)
- **Quality & Testing:** Vitest, ESLint, Prettier, GitHub Actions CI

## Getting Started

```bash
# 1. Start local PostgreSQL 16
docker compose up -d

# 2. Copy environment template
cp .env.example .env

# 3. Install workspace dependencies
pnpm install

# 4. Run checks & dev servers
pnpm typecheck && pnpm lint && pnpm test
pnpm dev
```
