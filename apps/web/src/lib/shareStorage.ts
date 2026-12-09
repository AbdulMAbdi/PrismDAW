import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import type { SharedPreviewSnapshot } from "@prismdaw/shared";
import { getDb, schema } from "@/db";

const SAFE_SHARE_ID_PATTERN = /^[a-zA-Z0-9_-]{6,32}$/;

const globalForShares = globalThis as typeof globalThis & {
  __prismSharedPreviews?: Map<string, SharedPreviewSnapshot>;
  __prismSharedPreviewsTableReady?: boolean;
};

function getMemoryStore(): Map<string, SharedPreviewSnapshot> {
  if (!globalForShares.__prismSharedPreviews) {
    globalForShares.__prismSharedPreviews = new Map<string, SharedPreviewSnapshot>();
  }
  return globalForShares.__prismSharedPreviews;
}

function getLocalShareDir(): string {
  return path.join(process.cwd(), ".next", "prism-shares");
}

function getLocalSharePath(id: string): string {
  return path.join(getLocalShareDir(), `${id}.json`);
}

export function isValidShareId(id: string): boolean {
  return SAFE_SHARE_ID_PATTERN.test(id);
}

async function ensurePostgresTable(): Promise<void> {
  if (globalForShares.__prismSharedPreviewsTableReady) return;
  const db = getDb();
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS shared_previews (
      id TEXT PRIMARY KEY,
      snapshot JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  globalForShares.__prismSharedPreviewsTableReady = true;
}

export async function saveSharedPreview(snapshot: SharedPreviewSnapshot): Promise<void> {
  if (!isValidShareId(snapshot.id)) {
    throw new Error("Invalid share ID.");
  }

  getMemoryStore().set(snapshot.id, snapshot);

  if (process.env.DATABASE_URL?.trim()) {
    try {
      await ensurePostgresTable();
      const db = getDb();
      await db
        .insert(schema.sharedPreviews)
        .values({
          id: snapshot.id,
          snapshot,
        })
        .onConflictDoUpdate({
          target: schema.sharedPreviews.id,
          set: { snapshot },
        });
      return;
    } catch (err) {
      console.warn("[shareStorage] Postgres save failed; falling back to local store:", err);
    }
  }

  try {
    await mkdir(getLocalShareDir(), { recursive: true });
    await writeFile(getLocalSharePath(snapshot.id), JSON.stringify(snapshot), "utf8");
  } catch {
    // Memory store already holds the snapshot in read-only serverless runtimes
  }
}

function normalizeLoadedSnapshot(snapshot: SharedPreviewSnapshot): SharedPreviewSnapshot {
  return {
    ...snapshot,
    allowExport: Boolean(snapshot.allowExport),
  };
}

export async function getSharedPreview(id: string): Promise<SharedPreviewSnapshot | null> {
  if (!isValidShareId(id)) return null;

  const cached = getMemoryStore().get(id);
  if (cached) return normalizeLoadedSnapshot(cached);

  if (process.env.DATABASE_URL?.trim()) {
    try {
      await ensurePostgresTable();
      const db = getDb();
      const rows = await db
        .select()
        .from(schema.sharedPreviews)
        .where(eq(schema.sharedPreviews.id, id))
        .limit(1);
      const found = rows[0]?.snapshot ?? null;
      if (found) {
        const normalized = normalizeLoadedSnapshot(found);
        getMemoryStore().set(id, normalized);
        return normalized;
      }
    } catch (err) {
      console.warn("[shareStorage] Postgres read failed; checking local fallback:", err);
    }
  }

  try {
    const raw = await readFile(getLocalSharePath(id), "utf8");
    const parsed = JSON.parse(raw) as SharedPreviewSnapshot;
    if (parsed && typeof parsed === "object" && parsed.id === id) {
      const normalized = normalizeLoadedSnapshot(parsed);
      getMemoryStore().set(id, normalized);
      return normalized;
    }
  } catch {
    // Not found on local disk
  }

  return null;
}
