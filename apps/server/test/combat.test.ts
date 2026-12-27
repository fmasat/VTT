import { describe, expect, it } from 'vitest'
import { seededRng } from '@vtt/core'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { buildApp } from '../src/app'
import { login } from './helpers'

const pilot = {
  name: 'Taro Oda', callsign: 'Oda', licenseLevel: 0, background: 'pbg_colonist',
  skills: ['sk_read_a_situation', 'sk_spot', 'sk_take_someone_out', 'sk_survive'].map(id => ({ id, rank: 1 })),
  talents: ['t_crack_shot', 't_infiltrator', 't_leader'].map(id => ({ id, rank: 1 })),
  mechSkills: { hull: 2, agi: 0, sys: 0, eng: 0 },
  mechs: [{ id: 'raijin', name: 'Raijin', frameId: 'mf_standard_pattern_i_everest',
    weapons: [{ mount: 'm0', slot: 0, id: 'mw_assault_rifle' }, { mount: 'm1', slot: 0, id: 'mw_tactical_knife' }, { mount: 'm1', slot: 1, id: 'mw_tactical_knife' }, { mount: 'm2', slot: 0, id: 'mw_anti_materiel_rifle' }],
    systems: ['ms_pattern_b_hex_charges', 'ms_rapid_burst_jump_jet_system', 'ms_type_3_projected_shield'] }]
}

async function setup() {
  const storage = createSqliteStorage(':memory:')
  const { app } = await buildApp({ storage, rng: seededRng(42) })
  const gm = await login(app, 'gm1'), player = await login(app, 'jugador1'), other = await login(app, 'jugador2'), outsider = await login(app, 'ajeno1')
  const c = (await gm.inject({ method: 'POST', url: '/api/campaigns', payload: { name: 'Cielo Roto', rulesetId: 'lancer' } })).json()
  for (const p of [player, other]) await p.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: c.joinCode } })
  const pl = (await player.inject({ method: 'POST', url: `/api/pilots?campaign=${c.id}`, payload: pilot })).json()
  const enc = (await gm.inject({ method: 'POST', url: `/api/encounters?campaign=${c.id}`, payload: { name: 'Emboscada', licenseLevel: 0, playerCount: 1, units: [
    { classId: 'npcc_assault', name: 'Assault', tier: 1, templateIds: [], optionalFeatureIds: [] },
    { classId: 'npcc_assault', name: 'Refuerzo', tier: 1, templateIds: ['npct_grunt'], optionalFeatureIds: [], reinforcement: true }] } })).json()
  const map = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/maps`, payload: { name: 'Ruinas' } })).json()
  const full = (await gm.inject(`/api/maps/${map.id}`)).json().map
  const data = { ...full.data, zones: [{ id: 'z1', type: 'adz', label: 'ADZ', color: '#3182ce', gmOnly: false, cells: ['1,1', '2,1'] }, { id: 'z2', type: 'edz', label: 'EDZ', color: '#c53030', gmOnly: false, cells: ['10,1', '11,1'] }], terrain: { '5,1': { marks: ['soft_cover'] } } }
  await gm.inject({ method: 'PUT', url: `/api/maps/${map.id}`, payload: { version: full.version, data } })
  return { app, storage, gm, player, other, outsider, c, pl, enc, map, done: async () => { await app.close(); storage.close() } }
}

describe('Combat Manager: API', () => {
  it('el GM crea el combate con PJ, NPC y refuerzos, y los coloca en sus zonas de despliegue', async () => {
    const { gm, player, c, enc, map, pl, done } = await setup()
    expect((await player.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: {} })).statusCode).toBe(403)
    const opts = (await gm.inject(`/api/campaigns/${c.id}/combat-options`)).json()
    expect(opts.pilots.map((p: any) => p.id)).toEqual([pl.id])
    const r = await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { encounterId: enc.id, mapId: map.id } })
    expect(r.statusCode).toBe(201)
    const cb = (await gm.inject(`/api/combats/${r.json().id}`)).json()
    const [oda, piloto, assault, refuerzo] = cb.view.combatants
    expect(piloto).toMatchObject({ kind: 'pilot', mounted: true, deployed: false, linkId: oda.id })
    expect(oda).toMatchObject({ kind: 'pc', name: 'Oda', side: 'player', cell: '1,1' })
    expect(oda.stats.hp).toBe(14)                        // Everest + HULL 2 (p. 36)
    expect(oda.weapons.map((w: any) => w.name)).toContain('Anti-Materiel Rifle')
    expect(assault).toMatchObject({ kind: 'npc', side: 'hostile', cell: '10,1', deployed: true })
    expect(assault.stats.hp).toBe(15)                    // Assault T1
    expect(refuerzo).toMatchObject({ deployed: false })
    expect(refuerzo.stats.hp).toBe(1)                    // Grunt: 1 HP
    expect(cb.view.combatants.length).toBe(4)
    await done()
  })

  it('jugadores: vista filtrada, solo actúan con su mecha y el servidor valida la versión', async () => {
    const { gm, player, other, outsider, c, enc, map, done } = await setup()
    const id = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { encounterId: enc.id, mapId: map.id } })).json().id
    expect((await outsider.inject(`/api/combats/${id}`)).statusCode).toBe(404)
    let v = (await player.inject(`/api/combats/${id}`)).json()
    expect(v.view.combatants.map((x: any) => x.name)).toEqual(['Oda', 'Oda (a pie)'])   // los NPC no revelados no se ven
    const send = (who: any, action: any, version: number) => who.inject({ method: 'POST', url: `/api/combats/${id}/actions`, payload: { version, action } })
    const assault = (await gm.inject(`/api/combats/${id}`)).json().view.combatants.find((x: any) => x.kind === 'npc')
    let g = (await send(gm, { type: 'reveal', id: assault.id, revealed: true }, v.combat.version)).json()
    v = (await player.inject(`/api/combats/${id}`)).json()
    const npc = v.view.combatants.find((x: any) => x.kind === 'npc')
    expect(npc.hp).toBeNull(); expect(npc.weapons).toEqual([])          // sin SCAN no ve números
    expect((await send(player, { type: 'start' }, v.combat.version)).statusCode).toBe(403)
    g = (await send(gm, { type: 'start' }, g.combat.version)).json()
    expect((await send(player, { type: 'start_turn', id: v.view.combatants[0].id }, 1)).statusCode).toBe(409)
    const oda = g.view.combatants[0]
    expect((await send(other, { type: 'start_turn', id: oda.id }, g.combat.version)).statusCode).toBe(403)
    let p = (await send(player, { type: 'start_turn', id: oda.id }, g.combat.version)).json()
    expect(p.view.turn.actorId).toBe(oda.id)
    const reach = (await player.inject({ method: 'POST', url: `/api/combats/${id}/query`, payload: { query: { type: 'reach', id: oda.id } } })).json()
    expect(reach.cells.length).toBeGreaterThan(5)
    p = (await send(player, { type: 'move', id: oda.id, to: '4,1' }, p.combat.version)).json()
    expect(p.view.combatants[0].cell).toBe('4,1')
    p = (await send(player, { type: 'tech', id: oda.id, mode: 'quick', options: [{ option: 'scan', target: assault.id }] }, p.combat.version)).json()
    expect(p.view.combatants.find((x: any) => x.kind === 'npc').stats.hp).toBe(15) // tras SCAN, los ve
    const atk = await send(player, { type: 'attack', id: oda.id, mode: 'skirmish', attacks: [{ weapon: 'm0:0', targets: [assault.id] }] }, p.combat.version)
    expect(atk.statusCode).toBe(200)
    expect(atk.json().events.some((e: any) => e.kind === 'attack' && /cobertura blanda/.test(e.text))).toBe(true)
    // deshacer (GM)
    const before = atk.json().combat.version
    const u = (await gm.inject({ method: 'POST', url: `/api/combats/${id}/undo` })).json()
    expect(u.combat.version).toBe(before + 1)
    expect(u.view.log.some((e: any) => e.kind === 'attack')).toBe(false)
    await done()
  })

  it('dar control de un PJ: otro jugador o todos lo manejan, el dueño lo conserva y termina con el combate', async () => {
    const { gm, player, other, c, enc, map, done } = await setup()
    const id = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { encounterId: enc.id, mapId: map.id } })).json().id
    const send = async (who: any, action: any) => { const version = (await gm.inject(`/api/combats/${id}`)).json().combat.version; return who.inject({ method: 'POST', url: `/api/combats/${id}/actions`, payload: { version, action } }) }
    const pcs = async (who: any) => (await who.inject(`/api/combats/${id}`)).json().view.combatants.filter((x: any) => ['pc', 'pilot', 'drone'].includes(x.kind))
    const [oda] = await pcs(gm), note = { type: 'adjust', id: oda.id, patch: { notes: 'x' } }
    const drone = { type: 'deploy_item', id: oda.id, kind: 'drone', name: 'Dron', cell: '2,1' }
    await send(gm, { type: 'start' })
    expect((await send(player, { type: 'share_control', id: oda.id, users: 'all' })).statusCode).toBe(403) // solo el GM
    expect((await send(gm, { type: 'share_control', id: oda.id, users: ['nadie'] })).statusCode).toBe(400)
    expect((await send(other, note)).statusCode).toBe(403)

    expect((await send(gm, { type: 'share_control', id: oda.id, users: [other.user.id] })).statusCode).toBe(200)
    expect((await pcs(other)).map((x: any) => x.mine)).toEqual([true, true]) // mecha y piloto
    expect((await pcs(player)).every((x: any) => x.mine)).toBe(true)
    expect((await send(other, { type: 'start_turn', id: oda.id })).statusCode).toBe(200)
    expect((await send(player, note)).statusCode).toBe(200)
    const dep = await send(other, drone)
    expect(dep.statusCode, dep.body).toBe(200)
    expect((await pcs(other)).map((x: any) => x.mine)).toEqual([true, true, true])

    await send(gm, { type: 'share_control', id: oda.id, users: [] })
    expect((await send(other, note)).statusCode).toBe(403)
    expect((await pcs(other)).some((x: any) => x.mine)).toBe(false) // tampoco lo desplegado
    await send(gm, { type: 'share_control', id: oda.id, users: 'all' })
    expect((await send(other, note)).statusCode).toBe(200)
    await send(gm, { type: 'end' })
    expect((await pcs(other)).some((x: any) => x.mine)).toBe(false)
    await done()
  })

  it('eliminar: PJ con combate en curso no se puede; el de un jugador sale de la campaña y lo conserva', async () => {
    const { gm, player, other, c, enc, map, pl, storage, done } = await setup()
    const del = (who: any, url: string) => who.inject({ method: 'DELETE', url })
    const id = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { encounterId: enc.id, mapId: map.id } })).json().id
    await gm.inject({ method: 'POST', url: `/api/combats/${id}/actions`, payload: { version: 1, action: { type: 'start' } } })
    for (const who of [gm, player]) {
      const r = await del(who, `/api/pilots/${pl.id}`)
      expect(r.statusCode).toBe(409); expect(r.json().error).toBe('PJ con combate en curso, finalice para eliminar')
    }
    expect((await del(other, `/api/pilots/${pl.id}`)).statusCode).toBe(404)
    expect((await del(player, `/api/combats/${id}`)).statusCode).toBe(403)
    expect((await del(player, `/api/encounters/${enc.id}`)).statusCode).toBe(404)
    // el encuentro se elimina y el combate sigue; un mapa que lo tenía asociado se puede seguir guardando
    let m = (await gm.inject(`/api/maps/${map.id}`)).json().map
    m = (await gm.inject({ method: 'PUT', url: `/api/maps/${map.id}`, payload: { version: m.version, data: { ...m.data, encounterId: enc.id } } })).json().map
    expect((await del(gm, `/api/encounters/${enc.id}`)).statusCode).toBe(204)
    expect((await gm.inject(`/api/combats/${id}`)).statusCode).toBe(200)
    const put = await gm.inject({ method: 'PUT', url: `/api/maps/${map.id}`, payload: { version: m.version, data: m.data } })
    expect(put.statusCode).toBe(200); expect(put.json().map.data.encounterId).toBeNull()

    expect((await del(gm, `/api/combats/${id}`)).statusCode).toBe(204) // en curso: se puede
    expect((await del(gm, `/api/pilots/${pl.id}`)).statusCode).toBe(204)
    expect((await gm.inject(`/api/campaigns/${c.id}/pilots`)).json()).toEqual([])
    expect(storage.pilots.getAny(pl.id)).toMatchObject({ ownerId: player.user.id, campaignId: null })
    expect((await del(player, `/api/pilots/${pl.id}`)).statusCode).toBe(204)
    expect(storage.pilots.getAny(pl.id)).toBeUndefined()
    await done()
  })

  it('salir y quitar jugador: no con combate en curso; sus PJ salen de la campaña y los conserva', async () => {
    const { gm, player, other, outsider, c, enc, map, pl, storage, done } = await setup()
    const drop = (who: any, u: any) => who.inject({ method: 'DELETE', url: `/api/campaigns/${c.id}/members/${u.user.id}` })
    const combat = async () => (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { encounterId: enc.id, mapId: map.id } })).json().id
    const act = async (id: string, action: any) => { const version = (await gm.inject(`/api/combats/${id}`)).json().combat.version; return gm.inject({ method: 'POST', url: `/api/combats/${id}/actions`, payload: { version, action } }) }
    const prep = await combat(), live = await combat()
    await act(live, { type: 'start' })
    expect((await drop(other, player)).statusCode).toBe(403)
    expect((await drop(outsider, player)).statusCode).toBe(404)
    expect((await drop(gm, gm)).statusCode).toBe(400)
    expect((await drop(gm, outsider)).statusCode).toBe(404)
    // con el PJ en un combate en curso no se puede, ni el GM ni el jugador
    for (const who of [gm, player]) expect((await drop(who, player)).statusCode).toBe(409)
    expect((await gm.inject(`/api/campaigns/${c.id}`)).json().members).toHaveLength(3)
    expect((await drop(other, other)).statusCode).toBe(204) // sin PJ en combate, sale

    await act(live, { type: 'end' })
    const before = storage.pilots.getAny(pl.id)!.data
    expect((await drop(gm, player)).statusCode).toBe(204)
    expect(storage.pilots.getAny(pl.id)).toMatchObject({ ownerId: player.user.id, campaignId: null, data: before }) // PJ y mechas intactos
    expect((await player.inject(`/api/pilots/${pl.id}`)).statusCode).toBe(200)
    expect((await player.inject(`/api/campaigns/${c.id}`)).statusCode).toBe(404)
    expect((await player.inject('/api/campaigns')).json()).toEqual([])
    expect((await gm.inject(`/api/campaigns/${c.id}/pilots`)).json()).toEqual([])
    // sale del combate en preparación (mecha y piloto); el terminado queda como estaba
    const refs = async (id: string) => (await gm.inject(`/api/combats/${id}`)).json().view.combatants.filter((x: any) => ['pc', 'pilot'].includes(x.kind)).length
    expect(await refs(prep)).toBe(0); expect(await refs(live)).toBe(2)
    // deshacer el final y volver a terminar no toca la ficha de quien ya no está
    await gm.inject({ method: 'POST', url: `/api/combats/${live}/undo` }); await act(live, { type: 'end' })
    expect(storage.pilots.getAny(pl.id)!.data).toEqual(before)
    // puede volver con el código y el mismo PJ
    await player.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: c.joinCode } })
    expect((await player.inject({ method: 'POST', url: `/api/campaigns/${c.id}/assign-pilot`, payload: { pilotId: pl.id } })).statusCode).toBe(200)
    await done()
  })

  it('pregenerados: el GM asigna una copia a un jugador y puede liberar el original', async () => {
    const { gm, player, other, outsider, c, storage, done } = await setup()
    const pre = (await gm.inject({ method: 'POST', url: `/api/pilots?campaign=${c.id}`, payload: { ...pilot, callsign: 'Q' } })).json()
    const post = (who: any, path: string, payload: any) => who.inject({ method: 'POST', url: `/api/campaigns/${c.id}/${path}`, payload: { pilotId: pre.id, ...payload } })
    expect((await post(player, 'assign-pregen', { userId: other.user.id })).statusCode).toBe(403)
    expect((await post(gm, 'assign-pregen', { userId: outsider.user.id })).statusCode).toBe(400)
    const r = await post(gm, 'assign-pregen', { userId: other.user.id })
    expect(r.statusCode).toBe(201)
    expect(storage.pilots.getAny(r.json().id)).toMatchObject({ ownerId: other.user.id, campaignId: c.id, pregenState: null, name: 'Q' })
    expect(storage.pilots.getAny(pre.id)?.pregenState).toBe('claimed')
    expect((await post(gm, 'assign-pregen', { userId: player.user.id })).statusCode).toBe(404) // ya tomado
    expect((await post(player, 'release-pregen', {})).statusCode).toBe(403)
    expect((await post(gm, 'release-pregen', {})).statusCode).toBe(200)
    expect((await post(player, 'claim-pregen', {})).statusCode).toBe(201)
    await done()
  })

  it('pregenerados: lo que importa el GM se puede asignar o tomar, y un personaje propio pasa a pregenerado y vuelve', async () => {
    const { gm, player, c, pl, storage, done } = await setup()
    const own = (await gm.inject({ method: 'POST', url: `/api/pilots?campaign=${c.id}`, payload: { ...pilot, callsign: 'Crash' } })).json()
    const file = (await gm.inject(`/api/pilots/${own.id}/export?force=1`)).json()
    const importAs = async (who: any, q = `?campaign=${c.id}`) => { const r = await who.inject({ method: 'POST', url: `/api/pilots/import${q}`, payload: file }); expect(r.statusCode).toBe(201); return r.json() }
    const imported = await importAs(gm)
    expect(imported.pregenState).toBe('available')
    expect((await importAs(player)).pregenState).toBeNull()   // lo que importa un jugador es suyo
    expect((await importAs(gm, '')).pregenState).toBeNull()   // fuera de una campaña no hay pregenerados
    expect((await player.inject({ method: 'POST', url: `/api/campaigns/${c.id}/claim-pregen`, payload: { pilotId: imported.id } })).statusCode).toBe(201)

    // los importados antes de la corrección quedaron como personajes del GM: se recuperan sin borrarlos
    storage.pilots.setPregenState(own.id, 'available', null)
    const set = (who: any, pilotId: string, pregen: any) => who.inject({ method: 'POST', url: `/api/campaigns/${c.id}/set-pregen`, payload: { pilotId, pregen } })
    const offered = async () => (await player.inject(`/api/campaigns/${c.id}/pregens`)).json().map((p: any) => p.id)
    expect(await offered()).toEqual([])
    expect((await set(player, own.id, true)).statusCode).toBe(403)
    expect((await set(gm, pl.id, true)).statusCode).toBe(404)   // el personaje de un jugador no se toca
    expect((await set(gm, own.id, undefined)).statusCode).toBe(400)
    expect((await set(gm, own.id, true)).statusCode).toBe(200)
    expect(await offered()).toEqual([own.id])
    expect((await set(gm, own.id, true)).statusCode).toBe(409)
    expect((await set(gm, own.id, false)).statusCode).toBe(200)
    expect(await offered()).toEqual([])

    // en un combate en curso no se cambia
    const cb = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { pilotIds: [own.id] } })).json()
    const st = await gm.inject({ method: 'POST', url: `/api/combats/${cb.id}/actions`, payload: { version: 1, action: { type: 'start' } } })
    expect(st.statusCode).toBe(200)
    expect((await set(gm, own.id, true)).statusCode).toBe(409)
    await done()
  })

  it('dados físicos: se piden los resultados (428) y con ellos se resuelve; al terminar se guarda el estado en la ficha', async () => {
    const { gm, player, c, enc, map, pl, done } = await setup()
    const id = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { encounterId: enc.id, mapId: map.id } })).json().id
    const send = (who: any, action: any, version: number, dice?: number[]) => who.inject({ method: 'POST', url: `/api/combats/${id}/actions`, payload: { version, action, ...(dice ? { dice } : {}) } })
    let g = (await gm.inject(`/api/combats/${id}`)).json()
    g = (await send(player, { type: 'dice_mode', manual: true }, g.combat.version)).json()
    g = (await send(gm, { type: 'start' }, g.combat.version)).json()
    const oda = g.view.combatants[0], npc = g.view.combatants.find((x: any) => x.kind === 'npc')
    g = (await send(player, { type: 'start_turn', id: oda.id }, g.combat.version)).json()
    g = (await send(gm, { type: 'place', id: npc.id, cell: '2,2' }, g.combat.version)).json()
    const atk = { type: 'attack', id: oda.id, mode: 'skirmish', attacks: [{ weapon: 'm0:0', targets: [npc.id] }] }
    const r1 = await send(player, atk, g.combat.version)
    expect(r1.statusCode).toBe(428)
    expect(r1.json().needDice.dice[0]).toMatchObject({ sides: 20 })
    const r2 = await send(player, atk, g.combat.version, [20, 6, 6])
    expect(r2.statusCode).toBe(200)
    expect(r2.json().view.log.some((e: any) => /d20 20 .*dif 6→-6.*impacta/.test(e.text))).toBe(true)
    // el jugador anota daño recibido a mano
    g = (await send(player, { type: 'damage', id: oda.id, parts: [{ type: 'Kinetic', amount: 3 }] }, r2.json().combat.version)).json()
    expect(g.view.combatants[0].hp).toBe(11)
    g = (await send(gm, { type: 'end' }, g.combat.version)).json()
    const saved = (await player.inject(`/api/pilots/${pl.id}`)).json()
    expect(saved.data.mechs[0].condition).toMatchObject({ hp: 11, structure: 4 })
    const rep = (await player.inject({ method: 'POST', url: `/api/pilots/${pl.id}/full-repair` })).json()
    expect(rep.data.mechs[0].condition).toBeUndefined()
    await done()
  })

  it('dados físicos: al perder STRUCTURE pide primero la tabla y System Trauma solo si hace falta', async () => {
    const { gm, player, c, enc, map, done } = await setup()
    const id = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { encounterId: enc.id, mapId: map.id } })).json().id
    const send = (who: any, action: any, version: number, dice?: number[]) => who.inject({ method: 'POST', url: `/api/combats/${id}/actions`, payload: { version, action, ...(dice ? { dice } : {}) } })
    let g = (await gm.inject(`/api/combats/${id}`)).json()
    g = (await send(player, { type: 'dice_mode', manual: true }, g.combat.version)).json()
    g = (await send(gm, { type: 'start' }, g.combat.version)).json()
    const oda = g.view.combatants[0]
    const dmg = { type: 'damage', id: oda.id, parts: [{ type: 'Kinetic', amount: oda.hp }] }
    const r1 = await send(player, dmg, g.combat.version)
    expect(r1.statusCode).toBe(428)
    expect(r1.json().needDice.dice).toHaveLength(1)
    expect(r1.json().needDice.dice[0].label).toMatch(/STRUCTURE/)
    const r2 = await send(player, dmg, g.combat.version, [3])
    expect(r2.statusCode).toBe(428)
    expect(r2.json().needDice.dice.map((d: any) => d.label)).toEqual([expect.stringMatching(/System Trauma/)])
    const r3 = await send(player, dmg, g.combat.version, [6])
    expect(r3.statusCode).toBe(200)
    await done()
  })

  it('askDice: antes de tirar pregunta qué dados hacen falta; sin dados la acción se aplica directo', async () => {
    const { gm, player, c, enc, map, done } = await setup()
    const id = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { encounterId: enc.id, mapId: map.id } })).json().id
    const send = (who: any, action: any, version: number, extra: any = {}) => who.inject({ method: 'POST', url: `/api/combats/${id}/actions`, payload: { version, action, ...extra } })
    let g = (await gm.inject(`/api/combats/${id}`)).json()
    g = (await send(gm, { type: 'start' }, g.combat.version, { askDice: true })).json()
    const oda = g.view.combatants[0], npc = g.view.combatants.find((x: any) => x.kind === 'npc')
    g = (await send(player, { type: 'start_turn', id: oda.id }, g.combat.version, { askDice: true })).json()
    g = (await send(gm, { type: 'place', id: npc.id, cell: '2,2' }, g.combat.version)).json()
    const atk = { type: 'attack', id: oda.id, mode: 'skirmish', attacks: [{ weapon: 'm0:0', targets: [npc.id] }] }
    const r1 = await send(player, atk, g.combat.version, { askDice: true })
    expect(r1.statusCode).toBe(428)
    expect((await gm.inject(`/api/combats/${id}`)).json().combat.version).toBe(g.combat.version)  // no se guardó nada
    const r2 = await send(player, atk, g.combat.version, { autoDice: true })
    expect(r2.statusCode).toBe(200)
    await done()
  })

  it('el GM suma NPC del catálogo y refuerzos durante el combate', async () => {
    const { gm, c, done } = await setup()
    const cb = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { name: 'Libre' } })).json()
    const r = await gm.inject({ method: 'POST', url: `/api/combats/${cb.id}/actions`, payload: { version: cb.version, action: { type: 'add_npc', classId: 'npcc_sniper', tier: 2 } } })
    expect(r.statusCode).toBe(200)
    expect(r.json().view.combatants.at(-1)).toMatchObject({ kind: 'npc', label: expect.stringContaining('T2') })
    await done()
  })
})

describe('Combat Manager: marcas de objetivo compartidas', () => {
  it('se comparten por turno, se filtran por visibilidad y solo valen ids del combate', async () => {
    const { gm, player, outsider, c, enc, map, done } = await setup()
    const id = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { encounterId: enc.id, mapId: map.id } })).json().id
    const cb = (await gm.inject(`/api/combats/${id}`)).json()
    const visible = (await player.inject(`/api/combats/${id}`)).json().view.combatants
    const assault = visible.find((x: any) => x.kind === 'pc')   // algo que el jugador ve
    const refuerzo = cb.view.combatants.find((x: any) => x.kind === 'npc' && !x.deployed)
    const r = await player.inject({ method: 'POST', url: `/api/combats/${id}/marks`, payload: { ids: [assault.id, 'no-existe'], seq: 3 } })
    expect(r.statusCode).toBe(200)
    expect(r.json().marks).toEqual([expect.objectContaining({ seq: 3, ids: [assault.id] })])
    expect((await gm.inject(`/api/combats/${id}`)).json().marks[0].ids).toEqual([assault.id])
    // el GM marca un refuerzo oculto: el jugador no lo ve
    await gm.inject({ method: 'POST', url: `/api/combats/${id}/marks`, payload: { ids: [refuerzo.id], seq: 3 } })
    const pv = (await player.inject(`/api/combats/${id}`)).json().marks
    expect(pv.flatMap((m: any) => m.ids)).not.toContain(refuerzo.id)
    // vaciar borra la marca propia; alguien de afuera no entra
    await player.inject({ method: 'POST', url: `/api/combats/${id}/marks`, payload: { ids: [] } })
    expect((await gm.inject(`/api/combats/${id}`)).json().marks.map((m: any) => m.ids)).toEqual([[refuerzo.id]])
    expect((await outsider.inject({ method: 'POST', url: `/api/combats/${id}/marks`, payload: { ids: [] } })).statusCode).toBe(404)
    await done()
  })
  it('ping en el mapa: solo miembros y dentro de la grilla, sin cambiar el combate', async () => {
    const { gm, player, outsider, c, enc, map, done } = await setup()
    const id = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { encounterId: enc.id, mapId: map.id } })).json().id
    const version = (await gm.inject(`/api/combats/${id}`)).json().combat.version
    const ping = (who: typeof gm, cell: unknown) => who.inject({ method: 'POST', url: `/api/combats/${id}/ping`, payload: { cell } })
    expect((await ping(player, '3,3')).statusCode).toBe(200)
    for (const bad of ['999,3', 'x', null]) expect((await ping(player, bad)).statusCode).toBe(400)
    expect((await ping(outsider, '3,3')).statusCode).toBe(404)
    expect((await gm.inject(`/api/combats/${id}`)).json().combat.version).toBe(version)
    await done()
  })
})
