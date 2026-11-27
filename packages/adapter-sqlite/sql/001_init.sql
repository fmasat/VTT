-- Esquema portable (SQLite hoy; la misma estructura se traduce a Postgres/Supabase usando JSONB).
CREATE TABLE IF NOT EXISTS content (
  ruleset_id TEXT NOT NULL,
  kind       TEXT NOT NULL,
  id         TEXT NOT NULL,
  name       TEXT NOT NULL,
  source     TEXT NOT NULL,
  data       TEXT NOT NULL,
  PRIMARY KEY (ruleset_id, kind, id)
);
CREATE INDEX IF NOT EXISTS idx_content_kind ON content (ruleset_id, kind);

CREATE TABLE IF NOT EXISTS encounters (
  id         TEXT PRIMARY KEY,
  ruleset_id TEXT NOT NULL,
  owner_id   TEXT NOT NULL,
  name       TEXT NOT NULL,
  data       TEXT NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_encounters_owner ON encounters (owner_id, ruleset_id);
