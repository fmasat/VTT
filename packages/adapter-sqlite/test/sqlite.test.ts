import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createSqliteStorage } from '../src'

const dir = mkdtempSync(join(tmpdir(), 'vtt-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('SqliteStorage', () => {
  it('contenido: upsert, lectura y conteo', () => {
    const s = createSqliteStorage(':memory:')
    s.content.upsertMany([{ rulesetId: 'x', kind: 'k', id: 'a', name: 'A', source: 's', data: { v: 1 } }])
    s.content.upsertMany([{ rulesetId: 'x', kind: 'k', id: 'a', name: 'A2', source: 's', data: { v: 2 } }])
    expect(s.content.count('x')).toBe(1); expect(s.content.get('x', 'k', 'a')?.data.v).toBe(2); expect(s.content.list('x', 'k')[0].name).toBe('A2')
  })
  it('encuentros: CRUD, versión y aislamiento por dueño', () => {
    const s = createSqliteStorage(':memory:')
    const e = s.encounters.create({ rulesetId: 'x', ownerId: 'u1', name: 'E', data: { a: 1 } })
    expect(e.version).toBe(1)
    expect(s.encounters.update(e.id, 'u1', { data: { a: 2 } })?.version).toBe(2)
    expect(s.encounters.get(e.id, 'u2')).toBeUndefined(); expect(s.encounters.update(e.id, 'u2', { name: 'x' })).toBeUndefined(); expect(s.encounters.delete(e.id, 'u2')).toBe(false)
    expect(s.encounters.list('u1')).toHaveLength(1); expect(s.encounters.delete(e.id, 'u1')).toBe(true); expect(s.encounters.list('u1')).toHaveLength(0)
  })
  it('persiste en disco al cerrar y reabrir', () => {
    const p = join(dir, 'a.sqlite'), s1 = createSqliteStorage(p)
    const e = s1.encounters.create({ rulesetId: 'x', ownerId: 'u', name: 'Persistente', data: { units: [1, 2] } }); s1.close()
    const s2 = createSqliteStorage(p)
    expect(s2.encounters.get(e.id, 'u')?.data.units).toEqual([1, 2]); s2.close()
  })
})
