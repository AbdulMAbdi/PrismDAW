import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

let cachedDb: Database | null = null;

export function getDb(): Database {
  if (cachedDb) {
    return cachedDb;
  }

  const connectionString =
    process.env.DATABASE_URL ?? "postgresql://prismdaw:prismdaw@localhost:5432/prismdaw";

  // TODO(db): configure connection pooling and migrations
  const client = postgres(connectionString, { prepare: false });
  cachedDb = drizzle(client, { schema });
  return cachedDb;
}

export { schema };
