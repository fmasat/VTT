import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { validateEncounterExport } from '@vtt/schemas'
import { buildApp } from '../src/app'
import { authed } from './helpers'

const dir = mkdtempSync(join(tmpdir(), 'vtt-acc-'))
const dbPath = join(dir, 'vtt.sqlite')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Flujo de aceptación de la Fase 1 (13 pasos), sin simulaciones: API real, SQLite real, reinicio real. */
describe('criterio de aceptación del MVP', () => {
  let id = ''
  it('pasos 1-9: abrir, consultar NPC DB, ficha, template, instancias, configurar, métricas y guardar', async () => {
    const storage = createSqliteStorage(dbPath)
    const app = await authed(await buildApp({ storage }))
    // 1. abrir la aplicación
    expect((await app.inject('/api/health')).json().ok).toBe(true)
    const page = await app.inject('/index.html'); expect(page.statusCode).toBe(200); expect(page.body).toContain('Encounter Builder')
    // 2. NPC Database funcional
    const all = (await app.inject('/api/lancer/classes')).json(); expect(all.length).toBeGreaterThan(50)
    // 3. buscar y seleccionar
    const found = (await app.inject('/api/lancer/classes?q=ace')).json(); expect(found.map((c: any) => c.id)).toContain('npcc_ace')
    const strikers = (await app.inject('/api/lancer/classes?role=striker&tier=2')).json(); expect(strikers.length).toBeGreaterThan(5); expect(strikers[0].tier).toBe(2)
    // 4. ficha completa
    const sheet = (await app.inject('/api/lancer/classes/npcc_ace?tier=1')).json()
    expect(sheet.baseFeatures).toHaveLength(3); expect(sheet.optionalFeatures).toHaveLength(5); expect(sheet.stats.hp).toEqual([10, 12, 14])
    expect(sheet.baseFeatures.some((f: any) => f.type === 'Weapon' && f.damage[0].type === 'Explosive')).toBe(true)
    // 5. aplicar un template
    const t = (await app.inject('/api/lancer/templates/npct_pirate')).json(); expect(t.baseFeatures.length).toBeGreaterThan(0)
    // 6. varias instancias
    const units = [1, 2, 3].map(n => ({ classId: 'npcc_ace', name: `Ace ${n}`, tier: 1, templateIds: n === 1 ? ['npct_pirate'] : [], optionalFeatureIds: [] }))
      .concat([{ classId: 'npcc_assault', name: 'Assault', tier: 1, templateIds: ['npct_veteran'], optionalFeatureIds: [] }])
    // 7. cantidad de jugadores, LL y Sitrep
    const body = { name: 'Emboscada', licenseLevel: 2, playerCount: 4, sitrepId: 'encombat_sitrep_05_control', environmentId: 'Extreme Cold', gmNotes: 'privado', units }
    // 8. métricas reales
    const m = (await app.inject({ method: 'POST', url: '/api/lancer/metrics', payload: body })).json()
    expect(m.total.activations.current).toBe(4); expect(m.total.stress.current).toBe(5); expect(m.total.activations.recommended).toBeCloseTo(6)
    expect(['trivial', 'easy', 'balanced', 'hard', 'lethal']).toContain(m.classification)
    // 9. guardar
    const saved = await app.inject({ method: 'POST', url: '/api/encounters', payload: body }); expect(saved.statusCode).toBe(201)
    id = saved.json().id; expect(id).toBeTruthy()
    await app.close(); storage.close()
  })
  it('pasos 10-13: cerrar y reabrir, recuperar y editar, exportar y validar contra el esquema', async () => {
    // 10. cerrar y volver a abrir la aplicación (nuevo proceso lógico, misma base de datos)
    const storage = createSqliteStorage(dbPath)
    const app = await authed(await buildApp({ storage }))
    // 11. recuperar y editar
    const rec = (await app.inject(`/api/encounters/${id}`)).json()
    expect(rec.name).toBe('Emboscada'); expect(rec.data.units).toHaveLength(4); expect(rec.data.gmNotes).toBe('privado')
    const edited = { ...rec.data, name: 'Emboscada v2', units: [...rec.data.units, { classId: 'npcc_assault', name: 'Refuerzo', tier: 1, templateIds: ['npct_grunt'], optionalFeatureIds: [], reinforcement: true }] }
    const upd = (await app.inject({ method: 'PUT', url: `/api/encounters/${id}`, payload: edited })).json()
    expect(upd.version).toBe(2); expect(upd.data.units).toHaveLength(5); expect(upd.metrics.total.activations.current).toBe(5)
    expect((await app.inject('/api/encounters')).json()).toHaveLength(1)
    // 12. exportar JSON
    const ex = await app.inject(`/api/encounters/${id}/export`); expect(ex.statusCode).toBe(200)
    const out = ex.json(); expect(out.itemType).toBe('Encounter'); expect(out.combatants).toHaveLength(5); expect(out.vtt.playerCount).toBe(4)
    // 13. validar la exportación contra el esquema proporcionado
    expect(validateEncounterExport(out)).toEqual({ valid: true, errors: [] })
    const v = (await app.inject({ method: 'POST', url: '/api/validate/encounter', payload: out })).json(); expect(v.valid).toBe(true)
    await app.close(); storage.close()
  })
  it('valida entradas y devuelve errores claros', async () => {
    const storage = createSqliteStorage(':memory:'); const app = await authed(await buildApp({ storage }))
    expect((await app.inject({ method: 'POST', url: '/api/encounters', payload: { licenseLevel: 99 } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'POST', url: '/api/encounters', payload: { playerCount: 0 } })).statusCode).toBe(400)
    expect((await app.inject('/api/encounters/no-existe')).statusCode).toBe(404)
    expect((await app.inject('/api/lancer/classes/nada')).statusCode).toBe(404)
    await app.close(); storage.close()
  })
  it('reimporta automáticamente el dataset si cambió, sin tocar los encuentros guardados', async () => {
    const storage = createSqliteStorage(':memory:')
    storage.content.upsertMany([{ rulesetId: 'lancer', kind: 'sitrep', id: 'viejo', name: 'Viejo', source: 'x', data: {} }])
    const enc = storage.encounters.create({ rulesetId: 'lancer', ownerId: 'local', name: 'Guardado', data: { units: [] } })
    const app = await authed(await buildApp({ storage }))
    expect(storage.content.get('lancer', 'sitrep', 'viejo')).toBeUndefined()
    expect(storage.content.get('lancer', 'sitrep', 'core_sitrep_06_recon')).toBeDefined()
    // el primer usuario registrado hereda lo guardado antes del login (dueño 'local')
    expect(storage.encounters.get(enc.id, 'local')).toBeUndefined()
    expect(storage.encounters.get(enc.id, app.user.id)?.name).toBe('Guardado')
    await app.close(); storage.close()
  })
})
