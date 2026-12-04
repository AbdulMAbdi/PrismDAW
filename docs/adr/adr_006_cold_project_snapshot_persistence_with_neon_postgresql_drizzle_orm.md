# ADR 006: Cold Project Snapshot Persistence with Neon PostgreSQL & Drizzle ORM

| Attribute | Specification |
| :--- | :--- |
| **Date (Backdated)** | December 3, 2026 (Phase 5 / Persistence & Studio Snapshots) |
| **Last Updated** | December 4, 2026 |
| **Status** | Accepted & Shipped (v1 Live) |

## Context

While active studio sessions maintain hot in-memory and Durable Object storage (`ctx.storage`) state for real-time collaboration, producers also need the ability to explicitly save named project snapshots, revisit saved versions within a studio, and load prior arrangements without writing every step toggle or slider move directly to a relational database.

## Decision

PrismDAW separates **hot real-time session state** (Cloudflare Durable Objects) from **cold named project snapshots** (Neon PostgreSQL + Drizzle ORM):

1. **Explicit Save/Load Snapshot API:** Producers trigger saves and loads explicitly via the Transport Bar **Save / Load** modal backed by Next.js API routes and Drizzle ORM against serverless Neon PostgreSQL.
2. **Self-Contained JSON Snapshot Payloads:** Saved snapshots capture complete musical state (patterns, step grids, melodic notes, pattern lengths, pattern-scoped reverb sends, song clips, BPM, and shader settings) using shared `@prismdaw/shared` contracts so loading a snapshot hydrates `useJamStore` and broadcasts the restored state cleanly to connected studio peers.
3. **Server-Side Database Isolation:** Database credentials (`DATABASE_URL`) remain strictly on the Next.js server layer (`apps/web`), keeping browser clients and Cloudflare Worker edge relays decoupled from direct SQL connections.

## Consequences

### Positive

- Zero SQL latency on live sequencing edits while providing durable, queryable project saves in serverless Postgres.
- Type-safe schema migrations and queries via Drizzle ORM without heavy runtime ORM overhead.

### Negative

- Unsaved real-time edits rely on Durable Object storage until a producer explicitly saves a named snapshot.
- Schema evolution of snapshot payloads requires backward-compatible defaults when loading older saved projects.

### Trade-offs

- Chose explicit snapshot persistence in Neon PostgreSQL + Drizzle ORM paired with hot Durable Object state over per-mutation SQL writes or browser-only `localStorage` persistence.