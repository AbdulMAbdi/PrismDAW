# ADR 002: Cloudflare Durable Objects & Authoritative Delta Sync

| Attribute | Details |
| :--- | :--- |
| **Date (Backdated)** | December 2, 2026 (Phase 4 / Multiplayer Architecture) |
| **Last Updated** | December 4, 2026 |
| **Status** | Accepted & Shipped (v1 Live) |

## Context

Real-time collaborative studio sessions require low-latency synchronization of pattern steps, piano roll notes, multi-bar pattern lengths, pattern-scoped reverb sends, tempo changes, presence, pattern soft-locks, and chat across connected peers.

Running a distributed multi-node state broker or writing every micro-edit directly to PostgreSQL would introduce coordination complexity, race conditions on concurrent edits, or 30–100ms database write latency per click.

## Decision

PrismDAW uses a per-studio Cloudflare Durable Object (`JamRoomDO`) with Hibernatable WebSockets and typed `@prismdaw/shared` message contracts:

- **Single-Writer Actor per Studio:** Each studio session maps to a unique `JamRoomDO` instance providing serialized single-threaded mutation handling and co-located `ctx.storage` persistence, paired with Neon PostgreSQL + Drizzle ORM for explicit project snapshot saves/loads.
- **Snapshot on Join + Granular Deltas + Monotonic `seq`:** Clients receive a full `ROOM_SNAPSHOT` on join and exchange small JSON deltas afterward. Every authoritative mutation increments `roomState.seq` and includes `senderId` so clients drop stale packets (`seq <= lastAppliedSeq`) and skip self-echoed DAW mutations (`senderId === localUserId`) while still advancing `lastAppliedSeq`.
- **Hibernation Hydration, RBAC & Cleanup:** `JamRoomDO` uses `acceptWebSocket()` and `server.serializeAttachment()` to retain socket identity across hibernation, calls `await this.ensureHydrated()` on incoming WebSocket events so post-hibernation wakes never reset `seq` to `0`, enforces `HOST`/`PERFORMER` vs. `VIEWER`/`SPECTATOR` permissions server-side, clamps inputs (BPM 40–240, pattern length 16–128 in 16-step increments, reverb 0–1, chat <= 500 chars and history capped at 100), and cleans up locks/presence safely on disconnect.
- **Client Reconnect & SSR-Safe Identity:** `JamRoomSocket` uses exponential backoff (1s up to 30s) and bounded outbound queueing (100 messages). Per-tab session identities (`usr-*`) and `sessionStorage` lobby confirmation hydrate after mount in `useEffect` to prevent Next.js SSR/client hydration mismatches.

## Consequences

### Positive

- Deterministic conflict serialization and sub-150-byte delta payloads without CRDT bundle overhead or Redis glue.
- Resilient presence, lock release, and sequence continuity across Durable Object hibernation and browser refreshes.

### Negative

- Last-write-wins sequencing on simultaneous edits to the exact same cell/note can overwrite a peer's concurrent change if both act within the same round trip.
- High-frequency slider drags require client-side throttling (e.g., 75ms for shader uniforms) to avoid flooding WebSocket frames and storage writes.

### Trade-offs

- Chose authoritative Durable Object sequencing + granular JSON deltas + soft pattern locks over CRDTs/OT and per-keystroke database persistence for simplicity, speed, and predictable studio behavior.