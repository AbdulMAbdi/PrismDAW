-- Phase 5 Cold Persistence Schema (Neon PostgreSQL)
-- TODO(db): apply via Drizzle migration or Neon SQL console once DATABASE_URL is provisioned

CREATE TABLE IF NOT EXISTS saved_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id TEXT NOT NULL,
  name TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- TODO(db): add index on (room_id, updated_at DESC) for fast room project listing
-- CREATE INDEX IF NOT EXISTS idx_saved_projects_room_updated ON saved_projects (room_id, updated_at DESC);
