import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ChatRepository, JournalRepository, BlobStore, CombatRecord, CombatRepository, MapRecord, MapRepository, CampaignRepository, CampaignRole, ContentRecord, ContentRepository, EncounterRecord, EncounterRepository, SessionRepository, Storage, UserRepository } from '@vtt/core'

const SQL = ['001_init.sql', '002_pilots.sql', '003_auth_campaigns.sql', '004_maps.sql', '005_combats.sql', '006_table.sql'].map(f => readFileSync(new URL(`../sql/${f}`, import.meta.url), 'utf8')).join('\n')

/** Archivos en disco (una carpeta). Las claves se validan para que no puedan salir de la carpeta. */
export function createFileBlobStore(dir: string): BlobStore {
  const file = (key: string) => { if (!/^[\w-]{1,100}$/.test(key)) throw new Error('Clave de archivo inválida'); return join(dir, key) }
  return {
    put(key, bytes) { mkdirSync(dir, { recursive: true }); writeFileSync(file(key), bytes) },
    get(key) { const f = file(key); return existsSync(f) ? readFileSync(f) : undefined },
    delete(key) { rmSync(file(key), { force: true }) }
  }
}
export function createMemoryBlobStore(): BlobStore {
  const m = new Map<string, Uint8Array>()
  return { put: (k, b) => { m.set(k, Uint8Array.from(b)) }, get: (k) => m.get(k), delete: (k) => { m.delete(k) } }
}

/** `blobDir`: carpeta de imágenes; por defecto `assets/` junto a la base (en memoria si la base es :memory:). */
export function createSqliteStorage(path: string, opts: { blobDir?: string } = {}): Storage {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(SQL)
  // Migración: campaign_id en documentos (nullable: los documentos previos quedan sueltos).
  for (const table of ['encounters', 'pilots']) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as any[]
    if (!cols.some(c => c.name === 'campaign_id')) db.exec(`ALTER TABLE ${table} ADD COLUMN campaign_id TEXT`)
    if (!cols.some(c => c.name === 'pregen_state')) db.exec(`ALTER TABLE ${table} ADD COLUMN pregen_state TEXT`)
    db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_campaign ON ${table} (campaign_id)`)
  }
  // Migración: segundo factor (TOTP).
  { const uc = db.prepare('PRAGMA table_info(users)').all() as any[]
    if (!uc.some(c => c.name === 'totp_secret')) db.exec('ALTER TABLE users ADD COLUMN totp_secret TEXT; ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0; ALTER TABLE users ADD COLUMN totp_recovery TEXT') }
  // Migración: enlace de voz por campaña.
  if (!(db.prepare('PRAGMA table_info(campaigns)').all() as any[]).some(c => c.name === 'voice_url')) db.exec('ALTER TABLE campaigns ADD COLUMN voice_url TEXT')

  const toContent = (r: any): ContentRecord => ({ rulesetId: r.ruleset_id, kind: r.kind, id: r.id, name: r.name, source: r.source, data: JSON.parse(r.data) })
  const upsert = db.prepare('INSERT INTO content (ruleset_id, kind, id, name, source, data) VALUES (?,?,?,?,?,?) ON CONFLICT(ruleset_id, kind, id) DO UPDATE SET name=excluded.name, source=excluded.source, data=excluded.data')

  const content: ContentRepository = {
    upsertMany(records) {
      db.transaction((rs: ContentRecord[]) => { for (const r of rs) upsert.run(r.rulesetId, r.kind, r.id, r.name, r.source, JSON.stringify(r.data)) })(records)
    },
    list: (rulesetId, kind) => db.prepare('SELECT * FROM content WHERE ruleset_id=? AND kind=? ORDER BY name').all(rulesetId, kind).map(toContent),
    get: (rulesetId, kind, id) => { const r = db.prepare('SELECT * FROM content WHERE ruleset_id=? AND kind=? AND id=?').get(rulesetId, kind, id); return r ? toContent(r) : undefined },
    count: (rulesetId) => (db.prepare('SELECT COUNT(*) AS n FROM content WHERE ruleset_id=?').get(rulesetId) as any).n,
    clear: (rulesetId) => { db.prepare('DELETE FROM content WHERE ruleset_id=?').run(rulesetId) }
  }

  const toDoc = (r: any): EncounterRecord => ({ id: r.id, rulesetId: r.ruleset_id, ownerId: r.owner_id, campaignId: r.campaign_id ?? null, pregenState: r.pregen_state ?? null, name: r.name, data: JSON.parse(r.data), version: r.version, createdAt: r.created_at, updatedAt: r.updated_at })
  /** Repositorio de documentos (encuentros, pilotos) sobre una tabla con la misma forma. */
  const documents = (table: 'encounters' | 'pilots'): EncounterRepository => ({
    create({ rulesetId, ownerId, name, data, campaignId, pregenState }) {
      const id = randomUUID(), now = new Date().toISOString()
      db.prepare(`INSERT INTO ${table} (id, ruleset_id, owner_id, campaign_id, pregen_state, name, data, version, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,?,?)`).run(id, rulesetId, ownerId, campaignId ?? null, pregenState ?? null, name, JSON.stringify(data), now, now)
      return toDoc(db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id))
    },
    update(id, ownerId, patch) {
      const cur = db.prepare(`SELECT * FROM ${table} WHERE id=? AND owner_id=?`).get(id, ownerId) as any
      if (!cur) return undefined
      db.prepare(`UPDATE ${table} SET name=?, data=?, version=version+1, updated_at=? WHERE id=?`)
        .run(patch.name ?? cur.name, patch.data !== undefined ? JSON.stringify(patch.data) : cur.data, new Date().toISOString(), id)
      return toDoc(db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id))
    },
    get: (id, ownerId) => { const r = db.prepare(`SELECT * FROM ${table} WHERE id=? AND owner_id=?`).get(id, ownerId); return r ? toDoc(r) : undefined },
    list(ownerId, rulesetId, campaignId) {
      const where = ['owner_id=?'], args: any[] = [ownerId]
      if (rulesetId) { where.push('ruleset_id=?'); args.push(rulesetId) }
      if (campaignId === null) where.push('campaign_id IS NULL')
      else if (campaignId !== undefined) { where.push('campaign_id=?'); args.push(campaignId) }
      return db.prepare(`SELECT * FROM ${table} WHERE ${where.join(' AND ')} ORDER BY updated_at DESC`).all(...args).map(toDoc)
    },
    getAny: (id) => { const r = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id); return r ? toDoc(r) : undefined },
    assignCampaign: (id, ownerId, campaignId) => db.prepare(`UPDATE ${table} SET campaign_id=?, updated_at=? WHERE id=? AND owner_id=? AND campaign_id IS NULL`).run(campaignId, new Date().toISOString(), id, ownerId).changes > 0,
    unassignCampaign: (id, campaignId) => db.prepare(`UPDATE ${table} SET campaign_id=NULL, updated_at=? WHERE id=? AND campaign_id=?`).run(new Date().toISOString(), id, campaignId).changes > 0,
    setPregenState: (id, from, to) => (from === null
      ? db.prepare(`UPDATE ${table} SET pregen_state=? WHERE id=? AND pregen_state IS NULL`).run(to, id)
      : db.prepare(`UPDATE ${table} SET pregen_state=? WHERE id=? AND pregen_state=?`).run(to, id, from)).changes > 0,
    listByCampaign: (campaignId) => db.prepare(`SELECT * FROM ${table} WHERE campaign_id=? ORDER BY updated_at DESC`).all(campaignId).map(toDoc),
    delete: (id, ownerId) => db.prepare(`DELETE FROM ${table} WHERE id=? AND owner_id=?`).run(id, ownerId).changes > 0,
    reassignOwner: (from, to) => db.prepare(`UPDATE ${table} SET owner_id=? WHERE owner_id=?`).run(to, from).changes
  })
  const encounters = documents('encounters')
  const pilots = documents('pilots')

  const toUser = (r: any) => ({ id: r.id, username: r.username, displayName: r.display_name, createdAt: r.created_at })
  const users: UserRepository = {
    create({ username, displayName, passwordHash }) {
      const id = randomUUID(), now = new Date().toISOString()
      db.prepare('INSERT INTO users (id, username, display_name, password_hash, created_at) VALUES (?,?,?,?,?)').run(id, username, displayName, passwordHash, now)
      return { id, username, displayName, createdAt: now }
    },
    findByUsername: (username) => { const r = db.prepare('SELECT * FROM users WHERE lower(username)=lower(?)').get(username) as any; return r ? { ...toUser(r), passwordHash: r.password_hash } : undefined },
    get: (id) => { const r = db.prepare('SELECT * FROM users WHERE id=?').get(id); return r ? toUser(r) : undefined },
    count: () => (db.prepare('SELECT COUNT(*) AS n FROM users').get() as any).n,
    getTwoFactor: (id) => { const r = db.prepare('SELECT totp_secret, totp_enabled, totp_recovery FROM users WHERE id=?').get(id) as any; return { secret: r?.totp_secret ?? null, enabled: !!r?.totp_enabled, recovery: r?.totp_recovery ? JSON.parse(r.totp_recovery) : [] } },
    setTwoFactor: (id, v) => { db.prepare('UPDATE users SET totp_secret=?, totp_enabled=?, totp_recovery=? WHERE id=?').run(v.secret, v.enabled ? 1 : 0, JSON.stringify(v.recovery ?? []), id) }
  }

  const sessions: SessionRepository = {
    create: ({ tokenHash, userId, expiresAt }) => { db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').run(tokenHash, userId, expiresAt) },
    find: (tokenHash) => { const r = db.prepare('SELECT * FROM sessions WHERE token_hash=?').get(tokenHash) as any; return r ? { userId: r.user_id, expiresAt: r.expires_at } : undefined },
    delete: (tokenHash) => { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash) },
    purgeExpired: (now) => db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(now).changes
  }

  const toCampaign = (r: any) => ({ id: r.id, name: r.name, rulesetId: r.ruleset_id, ownerId: r.owner_id, joinCode: r.join_code, createdAt: r.created_at, voiceUrl: r.voice_url ?? null })
  const campaigns: CampaignRepository = {
    create({ name, rulesetId, ownerId, joinCode }) {
      const id = randomUUID(), now = new Date().toISOString()
      db.transaction(() => {
        db.prepare('INSERT INTO campaigns (id, name, ruleset_id, owner_id, join_code, created_at) VALUES (?,?,?,?,?,?)').run(id, name, rulesetId, ownerId, joinCode, now)
        db.prepare('INSERT INTO campaign_members (campaign_id, user_id, role, joined_at) VALUES (?,?,?,?)').run(id, ownerId, 'gm', now)
      })()
      return { id, name, rulesetId, ownerId, joinCode, createdAt: now }
    },
    get: (id) => { const r = db.prepare('SELECT * FROM campaigns WHERE id=?').get(id); return r ? toCampaign(r) : undefined },
    findByCode: (code) => { const r = db.prepare('SELECT * FROM campaigns WHERE join_code=?').get(code); return r ? toCampaign(r) : undefined },
    setJoinCode: (id, code) => { db.prepare('UPDATE campaigns SET join_code=? WHERE id=?').run(code, id) },
    setVoiceUrl: (id, url) => { db.prepare('UPDATE campaigns SET voice_url=? WHERE id=?').run(url, id) },
    addMember: (campaignId, userId, role) => { db.prepare('INSERT OR IGNORE INTO campaign_members (campaign_id, user_id, role, joined_at) VALUES (?,?,?,?)').run(campaignId, userId, role, new Date().toISOString()) },
    removePlayer: (campaignId, userId) => db.transaction(() => {
      if (!db.prepare("DELETE FROM campaign_members WHERE campaign_id=? AND user_id=? AND role='player'").run(campaignId, userId).changes) return false
      db.prepare('UPDATE pilots SET campaign_id=NULL, updated_at=? WHERE campaign_id=? AND owner_id=?').run(new Date().toISOString(), campaignId, userId)
      return true
    })(),
    role: (campaignId, userId) => (db.prepare('SELECT role FROM campaign_members WHERE campaign_id=? AND user_id=?').get(campaignId, userId) as any)?.role as CampaignRole | undefined,
    listForUser: (userId) => db.prepare('SELECT c.*, m.role FROM campaigns c JOIN campaign_members m ON m.campaign_id=c.id WHERE m.user_id=? ORDER BY m.joined_at DESC').all(userId).map((r: any) => ({ ...toCampaign(r), role: r.role })),
    members: (campaignId) => db.prepare('SELECT u.id, u.username, u.display_name, m.role, m.joined_at FROM campaign_members m JOIN users u ON u.id=m.user_id WHERE m.campaign_id=? ORDER BY m.role, m.joined_at').all(campaignId)
      .map((r: any) => ({ userId: r.id, username: r.username, displayName: r.display_name, role: r.role, joinedAt: r.joined_at })),
    delete: (id) => db.transaction(() => {
      if (!db.prepare('SELECT 1 FROM campaigns WHERE id=?').get(id)) return undefined
      const deletedPilotIds = (db.prepare('SELECT id FROM pilots WHERE campaign_id=? AND pregen_state IS NOT NULL').all(id) as any[]).map(r => r.id)
      db.prepare('DELETE FROM pilots WHERE campaign_id=? AND pregen_state IS NOT NULL').run(id)
      db.prepare('UPDATE pilots SET campaign_id=NULL, updated_at=? WHERE campaign_id=?').run(new Date().toISOString(), id)
      db.prepare('DELETE FROM encounters WHERE campaign_id=?').run(id)
      db.prepare('DELETE FROM campaigns WHERE id=?').run(id) // maps, combats y miembros caen en cascada
      return { deletedPilotIds }
    })()
  }

  const toMap = (r: any): MapRecord => ({ id: r.id, campaignId: r.campaign_id, ownerId: r.owner_id, name: r.name, visibleToPlayers: !!r.visible_to_players, data: JSON.parse(r.data), version: r.version, createdAt: r.created_at, updatedAt: r.updated_at })
  const getMap = (id: string) => { const r = db.prepare('SELECT * FROM maps WHERE id=?').get(id); return r ? toMap(r) : undefined }
  const maps: MapRepository = {
    create({ campaignId, ownerId, name, data }) {
      const id = randomUUID(), now = new Date().toISOString()
      db.prepare('INSERT INTO maps (id, campaign_id, owner_id, name, visible_to_players, data, version, created_at, updated_at) VALUES (?,?,?,?,0,?,1,?,?)').run(id, campaignId, ownerId, name, JSON.stringify(data), now, now)
      return getMap(id)!
    },
    get: getMap,
    listByCampaign: (campaignId) => db.prepare('SELECT * FROM maps WHERE campaign_id=? ORDER BY updated_at DESC').all(campaignId).map(toMap),
    update(id, expectedVersion, patch) {
      const cur = getMap(id); if (!cur) return undefined
      const res = db.prepare('UPDATE maps SET name=?, visible_to_players=?, data=?, version=version+1, updated_at=? WHERE id=? AND version=?').run(
        patch.name ?? cur.name, (patch.visibleToPlayers ?? cur.visibleToPlayers) ? 1 : 0, JSON.stringify(patch.data ?? cur.data), new Date().toISOString(), id, expectedVersion)
      return res.changes ? getMap(id) : 'conflict'
    },
    delete: (id) => db.prepare('DELETE FROM maps WHERE id=?').run(id).changes > 0
  }
  const blobs = opts.blobDir ? createFileBlobStore(opts.blobDir) : path === ':memory:' ? createMemoryBlobStore() : createFileBlobStore(join(dirname(path), 'assets'))

  const toCombat = (r: any): CombatRecord => ({ id: r.id, campaignId: r.campaign_id, ownerId: r.owner_id, rulesetId: r.ruleset_id, name: r.name, status: r.status, encounterId: r.encounter_id ?? null, mapId: r.map_id ?? null, state: JSON.parse(r.state), version: r.version, createdAt: r.created_at, updatedAt: r.updated_at })
  const getCombat = (id: string) => { const r = db.prepare('SELECT * FROM combats WHERE id=?').get(id); return r ? toCombat(r) : undefined }
  const SNAPSHOTS = 30
  const combats: CombatRepository = {
    create({ campaignId, ownerId, rulesetId, name, encounterId, mapId, state, status }) {
      const id = randomUUID(), now = new Date().toISOString()
      db.prepare('INSERT INTO combats (id, campaign_id, owner_id, ruleset_id, name, status, encounter_id, map_id, state, version, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,?,?)')
        .run(id, campaignId, ownerId, rulesetId, name, status ?? 'setup', encounterId, mapId, JSON.stringify(state), now, now)
      return getCombat(id)!
    },
    get: getCombat,
    listByCampaign: (campaignId) => db.prepare('SELECT * FROM combats WHERE campaign_id=? ORDER BY updated_at DESC').all(campaignId).map(toCombat),
    update(id, expectedVersion, patch, opts) {
      const cur = db.prepare('SELECT * FROM combats WHERE id=?').get(id) as any
      if (!cur) return undefined
      return db.transaction(() => {
        const res = db.prepare('UPDATE combats SET name=?, status=?, state=?, version=version+1, updated_at=? WHERE id=? AND version=?')
          .run(patch.name ?? cur.name, patch.status ?? cur.status, patch.state !== undefined ? JSON.stringify(patch.state) : cur.state, new Date().toISOString(), id, expectedVersion)
        if (!res.changes) return 'conflict' as const
        if (patch.state !== undefined && opts?.snapshot !== false) {
          db.prepare('INSERT OR REPLACE INTO combat_snapshots (combat_id, version, status, state) VALUES (?,?,?,?)').run(id, cur.version, cur.status, cur.state)
          db.prepare('DELETE FROM combat_snapshots WHERE combat_id=? AND version <= ?').run(id, cur.version - SNAPSHOTS)
        }
        return getCombat(id)!
      })()
    },
    popSnapshot(id) {
      const r = db.prepare('SELECT * FROM combat_snapshots WHERE combat_id=? ORDER BY version DESC LIMIT 1').get(id) as any
      if (!r) return undefined
      db.prepare('DELETE FROM combat_snapshots WHERE combat_id=? AND version=?').run(id, r.version)
      return { version: r.version, status: r.status, state: JSON.parse(r.state) }
    },
    delete: (id) => db.prepare('DELETE FROM combats WHERE id=?').run(id).changes > 0
  }

  const chat: ChatRepository = {
    add({ campaignId, userId, toUserId, kind, text, data }) {
      const id = randomUUID(), now = new Date().toISOString()
      const r = db.prepare('INSERT INTO chat_messages (id, campaign_id, user_id, to_user_id, kind, text, data, created_at) VALUES (?,?,?,?,?,?,?,?)').run(id, campaignId, userId, toUserId, kind, text, data === undefined ? null : JSON.stringify(data), now)
      return chat.list(campaignId, userId, { afterSeq: Number(r.lastInsertRowid) - 1, limit: 1 })[0]
    },
    list(campaignId, viewerId, opts = {}) {
      const limit = Math.min(500, Math.max(1, opts.limit ?? 200))
      const rows = db.prepare(`SELECT m.*, u.display_name AS name, t.display_name AS to_name FROM chat_messages m JOIN users u ON u.id=m.user_id LEFT JOIN users t ON t.id=m.to_user_id
        WHERE m.campaign_id=? AND m.seq>? AND (m.to_user_id IS NULL OR m.to_user_id=? OR m.user_id=?) ORDER BY m.seq DESC LIMIT ?`).all(campaignId, opts.afterSeq ?? 0, viewerId, viewerId, limit) as any[]
      return rows.reverse().map(r => ({ id: r.id, seq: r.seq, campaignId: r.campaign_id, userId: r.user_id, displayName: r.name, toUserId: r.to_user_id, toName: r.to_name, kind: r.kind, text: r.text, ...(r.data ? { data: JSON.parse(r.data) } : {}), createdAt: r.created_at }))
    }
  }

  const toJournal = (r: any) => ({ id: r.id, campaignId: r.campaign_id, ownerId: r.owner_id, title: r.title, body: r.body, folder: r.folder, visibility: r.visibility, image: r.image ? JSON.parse(r.image) : null, links: JSON.parse(r.links || '{}'), createdAt: r.created_at, updatedAt: r.updated_at })
  const journal: JournalRepository = {
    create(e) {
      const id = randomUUID(), now = new Date().toISOString()
      db.prepare('INSERT INTO journal_entries (id, campaign_id, owner_id, title, body, folder, visibility, image, links, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, e.campaignId, e.ownerId, e.title, e.body, e.folder ?? '', e.visibility, e.image ? JSON.stringify(e.image) : null, JSON.stringify(e.links ?? {}), now, now)
      return journal.get(id)!
    },
    get: (id) => { const r = db.prepare('SELECT * FROM journal_entries WHERE id=?').get(id); return r ? toJournal(r) : undefined },
    listByCampaign: (campaignId) => db.prepare('SELECT * FROM journal_entries WHERE campaign_id=? ORDER BY folder, title').all(campaignId).map(toJournal),
    update(id, p) {
      const cur = journal.get(id); if (!cur) return undefined
      const n = { ...cur, ...p }
      db.prepare('UPDATE journal_entries SET title=?, body=?, folder=?, visibility=?, image=?, links=?, updated_at=? WHERE id=?')
        .run(n.title, n.body, n.folder, n.visibility, n.image ? JSON.stringify(n.image) : null, JSON.stringify(n.links ?? {}), new Date().toISOString(), id)
      return journal.get(id)
    },
    delete: (id) => db.prepare('DELETE FROM journal_entries WHERE id=?').run(id).changes > 0
  }

  return {
    content, encounters, pilots, users, sessions, campaigns, maps, blobs, combats, chat, journal,
    backup: async (dest: string) => { if (path === ':memory:') throw new Error('Una base en memoria no se respalda'); mkdirSync(dirname(dest), { recursive: true }); await db.backup(dest) },
    close: () => db.close()
  }
}
