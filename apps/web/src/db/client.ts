import { sql } from "drizzle-orm";
import { getDb, schema, type Database } from "./index";

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getRequiredDatabaseUrl(): string {
  const rawUrl = process.env.DATABASE_URL?.trim();
  if (!rawUrl) {
    throw new Error("DATABASE_URL is not configured. Set it in .env.local or deployment secrets.");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("DATABASE_URL is not a valid connection string.");
  }

  const isLocalHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (!isLocalHost && parsed.searchParams.get("sslmode") !== "require") {
    parsed.searchParams.set("sslmode", "require");
  }

  return parsed.toString();
}

export function getPersistenceClient(): Database {
  // Ensures DATABASE_URL is present and SSL-enforced before returning the Drizzle/Neon client.
  getRequiredDatabaseUrl();
  return getDb();
}

export async function checkDatabaseHealth(): Promise<{ ok: boolean; error?: string }> {
  if (!isDatabaseConfigured()) {
    return { ok: false, error: "DATABASE_URL is missing" };
  }

  try {
    const db = getPersistenceClient();
    await db.execute(sql`select 1`);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Database health check failed",
    };
  }
}

export { schema, type Database };