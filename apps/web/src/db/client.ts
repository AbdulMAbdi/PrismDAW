import { getDb, schema, type Database } from "./index";

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getPersistenceClient(): Database {
  // TODO(db): configure Neon Postgres (DATABASE_URL) pooling, SSL enforcement, and health checks
  return getDb();
}

export { schema, type Database };
