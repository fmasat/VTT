-- Fase 2: pilotos (Character Manager). Los mechas viven dentro del documento del piloto (Mech Roster).
CREATE TABLE IF NOT EXISTS pilots (
  id         TEXT PRIMARY KEY,
  ruleset_id TEXT NOT NULL,
  owner_id   TEXT NOT NULL,
  name       TEXT NOT NULL,
  data       TEXT NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pilots_owner ON pilots (owner_id, ruleset_id);
