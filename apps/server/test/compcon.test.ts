import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { validateNpcExport } from '@vtt/schemas'
import { buildApp } from '../src/app'
import { authed } from './helpers'

const fx = (n: string) => JSON.parse(readFileSync(new URL(`../../../packages/schemas/fixtures/${n}`, import.meta.url), 'utf8'))

describe('API de compatibilidad con COMP/CON', () => {
  it('importa encuentro y NPC de COMP/CON, y exporta un NPC suelto', async () => {
    const storage = createSqliteStorage(':memory:')
    const app = await authed(await buildApp({ storage }))
    const r = await app.inject({ method: 'POST', url: '/api/encounters/import', payload: fx('encounter.example.json') })
    expect(r.statusCode).toBe(201)
    const rec = r.json(); expect(rec.data.units.length).toBe(2); expect(rec.metrics.total.activations.current).toBeGreaterThan(0)
    const n = (await app.inject({ method: 'POST', url: '/api/lancer/import/npc', payload: fx('npc.example.json') })).json()
    expect(n.units).toHaveLength(1)
    const u = await app.inject(`/api/encounters/${rec.id}/units/${rec.data.units[0].id}/export`)
    expect(u.statusCode).toBe(200); expect(validateNpcExport(u.json()).valid).toBe(true)
    // ida y vuelta por la API
    const ex = (await app.inject(`/api/encounters/${rec.id}/export`)).json()
    const back = (await app.inject({ method: 'POST', url: '/api/encounters/import', payload: ex })).json()
    expect(back.data.units).toEqual(rec.data.units)
    expect((await app.inject({ method: 'POST', url: '/api/encounters/import', payload: { foo: 1 } })).statusCode).toBe(400)
    await app.close(); storage.close()
  })
})
