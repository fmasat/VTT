import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { validatePilotExport } from '@vtt/schemas'
import { buildApp } from '../src/app'
import { authed } from './helpers'

const dir = mkdtempSync(join(tmpdir(), 'vtt-pc-'))
const dbPath = join(dir, 'vtt.sqlite')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const pilot = {
  name: 'Taro Oda', callsign: 'Oda', playerName: 'Franco', licenseLevel: 0, background: 'pbg_colonist',
  skills: ['sk_read_a_situation', 'sk_spot', 'sk_take_someone_out', 'sk_survive'].map(id => ({ id, rank: 1 })),
  talents: ['t_crack_shot', 't_infiltrator', 't_leader'].map(id => ({ id, rank: 1 })),
  mechSkills: { hull: 2, agi: 0, sys: 0, eng: 0 },
  loadout: { armor: ['pg_light_hardsuit'], weapons: [{ id: 'pg_medium_signature', damageType: 'Kinetic' }], gear: ['pg_extra_rations'] },
  mechs: [{ id: 'raijin', name: 'Raijin', frameId: 'mf_standard_pattern_i_everest',
    weapons: [{ mount: 'm0', slot: 0, id: 'mw_assault_rifle' }, { mount: 'm1', slot: 0, id: 'mw_tactical_knife' }, { mount: 'm1', slot: 1, id: 'mw_tactical_knife' }, { mount: 'm2', slot: 0, id: 'mw_anti_materiel_rifle' }],
    systems: ['ms_pattern_b_hex_charges', 'ms_rapid_burst_jump_jet_system', 'ms_type_3_projected_shield'] }]
}

describe('Character Manager y Mech Roster (API)', () => {
  let id = ''
  it('consulta el contenido de PJ', async () => {
    const storage = createSqliteStorage(dbPath)
    const app = await authed(await buildApp({ storage }))
    const meta = (await app.inject('/api/lancer/pc/meta')).json()
    expect(meta.counts.frame).toBeGreaterThan(40); expect(meta.progression[3]).toMatchObject({ ll: 3, grit: 2, coreBonuses: 1 })
    const frames = (await app.inject('/api/lancer/pc/frames')).json(); expect(frames.find((f: any) => f.id === 'mf_raleigh').mounts).toEqual(['Aux/Aux', 'Flex', 'Heavy'])
    const lic = (await app.inject('/api/lancer/pc/licenses')).json(); expect(lic.find((l: any) => l.id === 'mf_raleigh').ranks['1'].map((x: any) => x.id)).toContain('mw_hand_cannon')
    expect((await app.inject('/api/lancer/pc/talents/t_ace')).json().ranks).toHaveLength(3)
    expect((await app.inject('/api/lancer/pc/nada')).statusCode).toBe(404)
    await app.close(); storage.close()
  })
  it('crea, valida, guarda y lista el roster', async () => {
    const storage = createSqliteStorage(dbPath)
    const app = await authed(await buildApp({ storage }))
    const v = (await app.inject({ method: 'POST', url: '/api/lancer/pc/validate', payload: pilot })).json()
    expect(v.valid).toBe(true); expect(v.mechs[0].stats.hp).toBe(14)
    const r = await app.inject({ method: 'POST', url: '/api/pilots', payload: pilot }); expect(r.statusCode).toBe(201)
    id = r.json().id; expect(r.json().name).toBe('Oda')
    const roster = (await app.inject('/api/roster')).json()
    expect(roster).toHaveLength(1); expect(roster[0]).toMatchObject({ pilot: 'Oda', name: 'Raijin', frame: { name: 'Everest' }, sp: { used: 6, total: 6 }, errors: 0 })
    await app.close(); storage.close()
  })
  it('tras reiniciar: recupera, edita (sube de LL), exporta según esquema e importa', async () => {
    const storage = createSqliteStorage(dbPath)
    const app = await authed(await buildApp({ storage }))
    const rec = (await app.inject(`/api/pilots/${id}`)).json(); expect(rec.data.mechs[0].name).toBe('Raijin')
    const up = { ...rec.data, licenseLevel: 1, licenses: [{ id: 'mf_raleigh', rank: 1 }] }
    const put = (await app.inject({ method: 'PUT', url: `/api/pilots/${id}`, payload: up })).json()
    expect(put.version).toBe(2); expect(put.validation.mechs[0].stats.hp).toBe(15); expect(put.validation.complete).toBe(false)
    const ex = await app.inject(`/api/pilots/${id}/export`); expect(ex.statusCode).toBe(200)
    expect(validatePilotExport(ex.json()).valid).toBe(true)
    const imp = await app.inject({ method: 'POST', url: '/api/pilots/import', payload: ex.json() }); expect(imp.statusCode).toBe(201)
    expect(imp.json().data.licenses).toEqual([{ id: 'mf_raleigh', rank: 1 }])
    const sample = JSON.parse(readFileSync(new URL('../../../packages/schemas/fixtures/pilot.example.json', import.meta.url), 'utf8'))
    const imp2 = (await app.inject({ method: 'POST', url: '/api/pilots/import', payload: sample })).json(); expect(imp2.name).toBe('Trumpet')
    expect((await app.inject('/api/pilots')).json()).toHaveLength(3)
    await app.close(); storage.close()
  })
  it('rechaza entradas inválidas y bloquea exportar pilotos que incumplen reglas', async () => {
    const storage = createSqliteStorage(dbPath)
    const app = await authed(await buildApp({ storage }))
    expect((await app.inject({ method: 'POST', url: '/api/pilots', payload: { licenseLevel: 40 } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'POST', url: '/api/pilots/import', payload: { EXPORT_TYPE: 'Save Encounter', data: {} } })).statusCode).toBe(400)
    const bad = (await app.inject({ method: 'POST', url: '/api/pilots', payload: { ...pilot, mechSkills: { hull: 6, agi: 0, sys: 0, eng: 0 } } })).json()
    expect(bad.validation.valid).toBe(false)
    expect((await app.inject(`/api/pilots/${bad.id}/export`)).statusCode).toBe(422)
    expect((await app.inject(`/api/pilots/${bad.id}/export?force=1`)).statusCode).toBe(200)
    expect((await app.inject({ method: 'DELETE', url: `/api/pilots/${bad.id}` })).statusCode).toBe(204)
    await app.close(); storage.close()
  })
})
