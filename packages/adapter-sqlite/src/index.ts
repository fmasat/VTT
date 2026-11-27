import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { readFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { CampaignRepository, CampaignRole, ContentRecord, ContentRepository, EncounterRecord, EncounterRepository, SessionRepository, Storage, UserRepository } from '@vtt/core'

const SQL = ['001_init.sql', '002_pilots.sql', '003_auth_campaigns.sql'].map(f => readFileSync(new URL(`../sql/${f}`, import.meta.url), 'utf8')).join('\n')

export function createSqliteStorage(path: string): Storage {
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
    count: () => (db.prepare('SELECT COUNT(*) AS n FROM users').get() as any).n
  }

  const sessions: SessionRepository = {
    create: ({ tokenHash, userId, expiresAt }) => { db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').run(tokenHash, userId, expiresAt) },
    find: (tokenHash) => { const r = db.prepare('SELECT * FROM sessions WHERE token_hash=?').get(tokenHash) as any; return r ? { userId: r.user_id, expiresAt: r.expires_at } : undefined },
    delete: (tokenHash) => { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash) },
    purgeExpired: (now) => db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(now).changes
  }

  const toCampaign = (r: any) => ({ id: r.id, name: r.name, rulesetId: r.ruleset_id, ownerId: r.owner_id, joinCode: r.join_code, createdAt: r.created_at })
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
    addMember: (campaignId, userId, role) => { db.prepare('INSERT OR IGNORE INTO campaign_members (campaign_id, user_id, role, joined_at) VALUES (?,?,?,?)').run(campaignId, userId, role, new Date().toISOString()) },
    role: (campaignId, userId) => (db.prepare('SELECT role FROM campaign_members WHERE campaign_id=? AND user_id=?').get(campaignId, userId) as any)?.role as CampaignRole | undefined,
    listForUser: (userId) => db.prepare('SELECT c.*, m.role FROM campaigns c JOIN campaign_members m ON m.campaign_id=c.id WHERE m.user_id=? ORDER BY m.joined_at DESC').all(userId).map((r: any) => ({ ...toCampaign(r), role: r.role })),
    members: (campaignId) => db.prepare('SELECT u.id, u.username, u.display_name, m.role, m.joined_at FROM campaign_members m JOIN users u ON u.id=m.user_id WHERE m.campaign_id=? ORDER BY m.role, m.joined_at').all(campaignId)
      .map((r: any) => ({ userId: r.id, username: r.username, displayName: r.display_name, role: r.role, joinedAt: r.joined_at }))
  }

  return { content, encounters, pilots, users, sessions, campaigns, close: () => db.close() }
}
