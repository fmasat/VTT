import { describe, expect, it } from 'vitest'
import { seededRng } from '@vtt/core'
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { buildApp } from '../src/app'
import { login } from './helpers'

const pilot = {
  name: 'Jack Black', callsign: 'Trumpet', licenseLevel: 0, background: 'pbg_celebrity', history: 'Músico',
  skills: ['sk_apply_fists_to_faces', 'sk_blow_something_up', 'sk_show_off', 'sk_stay_cool'].map(id => ({ id, rank: 1 })),
  talents: ['t_ace', 't_gunslinger', 't_skirmisher'].map(id => ({ id, rank: 1 })),
  mechSkills: { hull: 0, agi: 2, sys: 0, eng: 0 },
  loadout: { armor: ['pg_assault_hardsuit'], weapons: [{ id: 'pg_medium_signature', damageType: 'Energy' }], gear: ['pg_dataplating'] },
  mechs: [{ id: 'zi', name: 'Tenacious Zi', frameId: 'mf_standard_pattern_i_everest',
    weapons: [{ mount: 'm0', slot: 0, id: 'mw_assault_rifle' }, { mount: 'm1', slot: 0, id: 'mw_tactical_melee_weapon' }, { mount: 'm2', slot: 0, id: 'mw_howitzer' }],
    systems: ['ms_eva_module', 'ms_pattern_a_smoke_charges', 'ms_type_3_projected_shield', 'ms_personalizations'] }]
}

async function setup() {
  const storage = createSqliteStorage(':memory:')
  const { app } = await buildApp({ storage, rng: seededRng(7) })
  const gm = await login(app, 'gm1'), player = await login(app, 'jugador1'), other = await login(app, 'jugador2'), outsider = await login(app, 'ajeno1')
  // Los textos esperados son los originales en inglés del libro (idioma de juego: inglés)
  for (const u of [gm, player, other, outsider]) await u.inject({ method: 'PUT', url: '/api/me/settings', payload: { game: 'en' } })
  const c = (await gm.inject({ method: 'POST', url: '/api/campaigns', payload: { name: 'Fichas', rulesetId: 'lancer' } })).json()
  for (const p of [player, other]) await p.inject({ method: 'POST', url: '/api/campaigns/join', payload: { code: c.joinCode } })
  const pl = (await player.inject({ method: 'POST', url: `/api/pilots?campaign=${c.id}`, payload: pilot })).json()
  const enc = (await gm.inject({ method: 'POST', url: `/api/encounters?campaign=${c.id}`, payload: { name: 'Duelo', licenseLevel: 0, playerCount: 1, environmentId: 'env_lowgravity', units: [
    { classId: 'npcc_ace', name: 'Champ1', pilotName: 'Aisling', tier: 1, templateIds: [], optionalFeatureIds: [] },
    { classId: 'npcc_assault', name: 'Escolta', tier: 1, templateIds: [], optionalFeatureIds: [], side: 'ally' }] } })).json()
  const id = (await gm.inject({ method: 'POST', url: `/api/campaigns/${c.id}/combats`, payload: { encounterId: enc.id } })).json().id
  const cs = (await gm.inject(`/api/combats/${id}`)).json().view.combatants
  const by = (n: string) => cs.find((x: any) => x.name === n)
  return { app, storage, gm, player, other, outsider, c, pl, id, by, done: async () => { await app.close(); storage.close() } }
}

describe('Fichas', () => {
  it('el combate copia el entorno del encuentro y lo ven los jugadores', async () => {
    const t = await setup()
    const env = (await t.player.inject(`/api/combats/${t.id}`)).json().view.environment
    expect(env).toMatchObject({ id: 'env_lowgravity', name: 'Low Gravity', source: 'Lancer Core Rulebook, p. 279' })
    expect(env.text).toContain('Mechs count as flying when they Boost')
    await t.done()
  })

  it('ficha de PJ: piloto y mecha resueltos como en COMP/CON', async () => {
    const { player, pl, done } = await setup()
    const s = (await player.inject(`/api/pilots/${pl.id}/sheet`)).json()
    expect(s.pilot).toMatchObject({ callsign: 'Trumpet', background: 'Celebrity', hp: 9, armor: 1, evasion: 8, edef: 8, speed: 4, grit: 0 })
    expect(s.pilot.skills[0]).toMatchObject({ bonus: 2 })
    expect(s.pilot.talents.map((t: any) => t.name)).toEqual(['Ace', 'Gunslinger', 'Skirmisher'])
    expect(s.pilot.talents[0].ranks[0].actions[0]).toMatchObject({ activation: 'Reaction' })
    expect(s.pilot.loadout.map((i: any) => i.kind)).toEqual(['Armor', 'Weapon', 'Gear'])
    expect(s.pilot.loadout[1].profile).toContain('Energy')
    expect(s.mech).toMatchObject({ name: 'Tenacious Zi', frame: 'Everest', hp: 12, structure: 4, heatcap: 6, stress: 4, repcap: 5, speed: 5, evasion: 10, edef: 8, sensors: 10, save: 10, attackBonus: 0, limitedBonus: 0 })
    expect(s.mech.overcharge).toEqual(['+1', '+1d3', '+1d6', '+1d6+4'])
    expect(s.mech.mounts.map((m: any) => m.label)).toEqual(['Main Mount', 'Flex Mount', 'Heavy Mount'])
    expect(s.mech.mounts[2].weapons[0].tags).toEqual(expect.arrayContaining(['Arcing', 'Loading']))
    expect(s.mech.systems.find((x: any) => x.name.includes('Smoke')).deployables.length).toBe(1)
    expect(s.mech.core.activeName).toBe('Power Up')
    const pdf = await player.inject(`/api/pilots/${pl.id}/sheet.pdf`)
    expect(pdf.statusCode).toBe(200)
    expect(pdf.headers['content-type']).toContain('application/pdf')
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-')
    if (process.env.SHEET_PDF_OUT) (await import('node:fs')).writeFileSync(process.env.SHEET_PDF_OUT, pdf.rawPayload)
    await done()
  })

  it('en combate: PJ y aliados visibles para todos; hostiles solo escaneados; el GM marca el escaneo', async () => {
    const { gm, player, other, outsider, id, by, done } = await setup()
    const pc = by('Trumpet'), ace = by('Champ1'), ally = by('Escolta')
    // otro jugador ve el PJ ajeno y el aliado
    const s = (await other.inject(`/api/combats/${id}/sheet/${pc.id}`)).json()
    expect(s).toMatchObject({ type: 'pc', tab: 'mech' })
    expect(s.mech.current).toMatchObject({ hp: 12, heat: 0 })
    expect((await other.inject(`/api/combats/${id}/sheet/${ally.id}`)).json().type).toBe('npc')
    expect((await other.inject(`/api/combats/${id}/sheet/${pc.id}/pdf`)).statusCode).toBe(200)
    // hostil sin escanear: no
    expect((await player.inject(`/api/combats/${id}/sheet/${ace.id}`)).statusCode).toBe(403)
    expect((await outsider.inject(`/api/combats/${id}/sheet/${pc.id}`)).statusCode).toBe(404)
    // el GM ve todo, con el piloto asignado al armar el NPC
    const g = (await gm.inject(`/api/combats/${id}/sheet/${ace.id}`)).json()
    expect(g.npc).toMatchObject({ name: 'Champ1', pilotName: 'Aisling', className: 'ACE', tier: 1, hp: 10, evasion: 12, edef: 8, hull: -2, agi: 3 })
    expect(g.npc.features.map((f: any) => f.name)).toEqual(expect.arrayContaining(['MISSILE LAUNCHER', 'BARREL ROLL']))
    expect(g.npc.features.find((f: any) => f.name === 'BARREL ROLL').trigger).toMatch(/attack hits/)
    // un jugador no puede marcar el escaneo
    const v = (await gm.inject(`/api/combats/${id}`)).json().combat.version
    expect((await player.inject({ method: 'POST', url: `/api/combats/${id}/actions`, payload: { version: v, action: { type: 'scan_mark', id: ace.id } } })).statusCode).toBe(403)
    // el GM lo revela y lo marca como escaneado → los jugadores ven la ficha
    let r = await gm.inject({ method: 'POST', url: `/api/combats/${id}/actions`, payload: { version: v, action: { type: 'reveal', id: ace.id, revealed: true } } })
    r = await gm.inject({ method: 'POST', url: `/api/combats/${id}/actions`, payload: { version: r.json().combat.version, action: { type: 'scan_mark', id: ace.id, scanned: true } } })
    expect(r.statusCode).toBe(200)
    expect((await player.inject(`/api/combats/${id}/sheet/${ace.id}`)).json().npc.name).toBe('Champ1')
    expect((await player.inject(`/api/combats/${id}/sheet/${ace.id}/pdf`)).statusCode).toBe(400)
    await done()
  })
})
