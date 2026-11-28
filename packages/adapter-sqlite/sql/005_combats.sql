-- Combat Manager: combates de campaña. El estado (propiedad del Ruleset) va en state (JSON).
CREATE TABLE IF NOT EXISTS combats (
  id           TEXT PRIMARY KEY,
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  owner_id     TEXT NOT NULL REFERENCES users(id),
  ruleset_id   TEXT NOT NULL,
  name         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'setup',
  encounter_id TEXT,
  map_id       TEXT,
  state        TEXT NOT NULL,
  version      INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_combats_campaign ON combats (campaign_id);
-- Instantáneas para deshacer (se guardan las últimas 30 por combate).
CREATE TABLE IF NOT EXISTS combat_snapshots (
  combat_id TEXT NOT NULL REFERENCES combats(id) ON DELETE CASCADE,
  version   INTEGER NOT NULL,
  status    TEXT NOT NULL,
  state     TEXT NOT NULL,
  PRIMARY KEY (combat_id, version)
);
