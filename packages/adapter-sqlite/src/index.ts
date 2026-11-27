import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { readFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ContentRecord, ContentRepository, EncounterRecord, EncounterRepository, Storage } from '@vtt/core'

const SQL = ['001_init.sql', '002_pilots.sql'].map(f => readFileSync(new URL(`../sql/${f}`, import.meta.url), 'utf8')).join('\n')

export function createSqliteStorage(path: string): Storage {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.exec(SQL)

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

  const toDoc = (r: any): EncounterRecord => ({ id: r.id, rulesetId: r.ruleset_id, ownerId: r.owner_id, name: r.name, data: JSON.parse(r.data), version: r.version, createdAt: r.created_at, updatedAt: r.updated_at })
  /** Repositorio de documentos (encuentros, pilotos) sobre una tabla con la misma forma. */
  const documents = (table: 'encounters' | 'pilots'): EncounterRepository => ({
    create({ rulesetId, ownerId, name, data }) {
      const id = randomUUID(), now = new Date().toISOString()
      db.prepare(`INSERT INTO ${table} (id, ruleset_id, owner_id, name, data, version, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?)`).run(id, rulesetId, ownerId, name, JSON.stringify(data), now, now)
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
    list: (ownerId, rulesetId) => (rulesetId
      ? db.prepare(`SELECT * FROM ${table} WHERE owner_id=? AND ruleset_id=? ORDER BY updated_at DESC`).all(ownerId, rulesetId)
      : db.prepare(`SELECT * FROM ${table} WHERE owner_id=? ORDER BY updated_at DESC`).all(ownerId)).map(toDoc),
    delete: (id, ownerId) => db.prepare(`DELETE FROM ${table} WHERE id=? AND owner_id=?`).run(id, ownerId).changes > 0
  })
  const encounters = documents('encounters')
  const pilots = documents('pilots')
  return { content, encounters, pilots, close: () => db.close() }
}
