import { describe, expect, it } from 'vitest'
import { seededRng } from '@vtt/core'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { buildApp } from '../src/app'
import { login } from './helpers'
import { remapIds } from '../src/transfer'

const pilot = {
  name: 'Taro Oda', callsign: 'Oda', licenseLevel: 0, background: 'pbg_colonist',
  skills: ['sk_read_a_situation', 'sk_spot', 'sk_take_someone_out', 'sk_survive'].map(id => ({ id, rank: 1 })),
  talents: ['t_crack_shot', 't_infiltrator', 't_leader'].map(id => ({ id, rank: 1 })),
  mechSkills: { hull: 2, agi: 0, sys: 0, eng: 0 },
  mechs: [{ id: 'raijin', name: 'Raijin', frameId: 'mf_standard_pattern_i_everest', weapons: [{ mount: 'm0', slot: 0, id: 'mw_assault_rifle' }], systems: [] }]
}
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex')

describe('Exportar e importar campañas', () => {
  it('remapIds reemplaza ids en valores y claves', () => {
    expect(remapIds({ a: 'x', x: ['x', 'y'], n: 1 }, new Map([['x', 'z']]))).toEqual({ a: 'z', z: ['z', 'y'], n: 1 })
  })

  it('exporta todo, revisa el archivo y lo importa como campaña nueva con ids nuevos', async () => {
    const storage = createSqliteStorage(':memory:')
    const { app } = await buildApp({ storage, rng: seededRng(1) })
    const gm = await login(app, 'gm1'), player = await login(app, 'jugador1'), other = await login(app, 'gm2')
    const c = (await gm.inject({ method: 'POST', url: '/api/campaigns', payload: { name: 'Cielo Roto', rulesetId: 'lancer' } })).json()
    await player.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: c.joinCode } })
    const pl = (await player.inject({ method: 'POST', url: `/api/pilots?campaign=${c.id}`, payload: pilot })).json()
    // el GM edita la ficha del jugador
    const edit = await gm.inject({ method: 'PUT', url: `/api/pilots/${pl.id}`, payload: { ...pilot, callsign: 'Oda-GM' } })
    expect(edit.statusCode).toBe(200)
    expect((await player.inject(`/api/pilots/${pl.id}`)).json().data.callsign).toBe('Oda-GM')
    expect((await other.inject(`/api/pilots/${pl.id}`)).statusCode).toBe(404)
    const enc = (await gm.inject({ method: 'POST', url: `/api/encounters?campaign=${c.id}`, payload: { name: 'Emboscada', licenseLevel: 0, playerCount: 1, units: [{ classId: 'npcc_assault', name: 'Assault', tier: 1, templateIds: [], optionalFeatureIds: [] }] } })).json()
    const map = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/maps`, payload: { name: 'Ruinas' } })).json()
    const full = (await gm.inject(`/api/maps/${map.id}`)).json().map
    await gm.inject({ method: 'PUT', url: `/api/maps/${map.id}`, payload: { version: full.version, data: { ...full.data, encounterId: enc.id } } })
    await gm.inject({ method: 'PUT', url: `/api/maps/${map.id}/background`, headers: { 'content-type': 'image/png' }, payload: png })
    const cb = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { encounterId: enc.id, mapId: map.id } })).json()

    expect((await player.inject(`/api/campaigns/${c.id}/export`)).statusCode).toBe(404)
    const bundle = (await gm.inject(`/api/campaigns/${c.id}/export`)).json()
    expect(bundle).toMatchObject({ format: 'vtt-campaign', campaign: { name: 'Cielo Roto', rulesetId: 'lancer' } })
    expect(bundle.pilots[0]).toMatchObject({ role: 'player', player: 'jugador1' })
    expect(bundle.maps[0].backgroundBase64).toBeTruthy()

    const dry = (await other.inject({ method: 'POST', url: '/api/campaigns/import?dryRun=1', payload: { bundle } })).json()
    expect(dry).toMatchObject({ counts: { pilots: 1, encounters: 1, maps: 1, combats: 1 }, warnings: [] })
    const bad = (await other.inject({ method: 'POST', url: '/api/campaigns/import?dryRun=1', payload: { bundle: { ...bundle, encounters: [{ ...bundle.encounters[0], data: { ...bundle.encounters[0].data, units: [{ classId: 'npcc_nope', templateIds: [] }] } }] } } })).json()
    expect(bad.warnings.join()).toMatch(/npcc_nope/)

    const r = await other.inject({ method: 'POST', url: '/api/campaigns/import', payload: { bundle, playerPilots: 'gm' } })
    expect(r.statusCode).toBe(201)
    const nc = r.json().campaign.id
    expect(nc).not.toBe(c.id)
    const opts = (await other.inject(`/api/campaigns/${nc}/combat-options`)).json()
    expect(opts.pilots).toHaveLength(1)                         // quedó del GM que importó, no como pregenerado
    expect(opts.pilots[0].id).not.toBe(pl.id)
    expect(opts.maps[0].encounterId).toBe(opts.encounters[0].id)  // referencia mapa → encuentro reescrita
    const combats = (await other.inject(`/api/campaigns/${nc}/combats`)).json()
    const view = (await other.inject(`/api/combats/${combats[0].id}`)).json()
    const pc = view.view.combatants.find((x: any) => x.kind === 'pc')
    expect(pc.ref.pilotId).toBe(opts.pilots[0].id)
    expect(view.combat.mapId).toBe(opts.maps[0].id)
    expect((await other.inject(`/api/maps/${opts.maps[0].id}/background`)).statusCode).toBe(200)
    // como pregenerados
    const r2 = (await other.inject({ method: 'POST', url: '/api/campaigns/import', payload: { bundle, includeCombats: false } })).json()
    expect((await other.inject(`/api/campaigns/${r2.campaign.id}/combat-options`)).json().pilots).toHaveLength(0)
    expect(r2.created.combats).toBe(0)
    await app.close(); storage.close()
  })
})
