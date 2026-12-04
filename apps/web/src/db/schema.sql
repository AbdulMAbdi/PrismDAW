-- Phase 5 Cold Persistence Schema (Neon PostgreSQL)
-- Apply via Drizzle migration or Neon SQL console once DATABASE_URL is provisioned.

CREATE TABLE IF NOT EXISTS saved_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(btrim(name)) > 0),
  snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_saved_projects_room_updated
  ON saved_projects (room_id, updated_at DESC);

-- Keep updated_at current whenever a saved project row is modified in SQL
CREATE OR REPLACE FUNCTION set_saved_projects_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_saved_projects_updated_at ON saved_projects;
CREATE TRIGGER trg_saved_projects_updated_at
  BEFORE UPDATE ON saved_projects
  FOR EACH ROW
  EXECUTE FUNCTION set_saved_projects_updated_at();