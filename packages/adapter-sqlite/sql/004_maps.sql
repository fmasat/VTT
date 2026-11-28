-- Map Engine: mapas de campaña. El contenido (grilla, capas, terreno, zonas, notas) va en data (JSON).
-- Las imágenes de fondo no van en la base: se guardan en el BlobStore (disco hoy, bucket de Storage en Supabase).
CREATE TABLE IF NOT EXISTS maps (
  id                 TEXT PRIMARY KEY,
  campaign_id        TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  owner_id           TEXT NOT NULL REFERENCES users(id),
  name               TEXT NOT NULL,
  visible_to_players INTEGER NOT NULL DEFAULT 0,
  data               TEXT NOT NULL,
  version            INTEGER NOT NULL DEFAULT 1,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_maps_campaign ON maps (campaign_id);
