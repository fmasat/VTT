import { describe, expect, it } from 'vitest'
import { seededRng } from '@vtt/core'
import { applyAction, newCombatState, queryCombat, viewCombat, type Combatant, type CombatState } from '../src/combat'

const stats = (o: any = {}) => ({ hp: 15, armor: 0, evasion: 8, edef: 8, speed: 4, sensors: 10, save: 10, heatcap: 6, size: 1, structure: 4, stress: 4, repcap: 4, techAttack: 0, attackBonus: 0, hull: 0, agi: 0, sys: 0, eng: 0, tierBonus: 1, ...o })
let n = 0
function mk(o: Omit<Partial<Combatant>, 'stats'> & { stats?: any } = {}): Combatant {
  const s = stats(o.stats)
  return {
    id: `c${++n}`, kind: 'pc', side: 'player', name: `C${n}`, controller: 'u1', label: '', ref: {}, tags: [], hp: s.hp, heat: 0, structure: s.structure, stress: s.stress, repairs: s.repcap,
    burn: 0, overshield: 0, cp: true, overchargeCount: 0, statuses: [], conditions: [], resist: [], immune: [], weapons: [], systems: [], cell: null, deployed: true, revealed: true,
    scanned: false, activations: 1, turnsThisRound: 0, turnCount: 0, reactionsUsed: [], lastReactionTurn: null, braceUntilTurn: null, bolsterUntilTurn: null, meltdownAtTurn: null,
    pendingChoices: [], dangerousCheckedRound: null, notes: '', ...o, stats: s
  } as Combatant
}
const weapon = (o: any = {}) => ({ key: 'w1', id: 'w', name: 'Rifle', size: 'Main', wtype: 'Rifle', mount: 'm0', tags: [], range: [{ type: 'Range', val: 10 }], damage: [{ type: 'Kinetic', val: 12 }], attackBonus: 20, accuracy: 0, loaded: true, uses: null, maxUses: null, recharge: null, charged: true, destroyed: false, effect: '', onHit: '', ...o })
const fixed = (v: number) => () => v
const gm = { userId: 'gm', role: 'gm' as const }
const ctx = (o: any = {}) => ({ viewer: gm, rng: seededRng(7), map: null, now: '2026-11-28T00:00:00Z', ...o })
const act = (s: CombatState, a: any, c: any = {}) => applyAction(s, a, ctx(c)).state
const by = (s: CombatState, id: string) => s.combatants.find(c => c.id === id)!
const grid = { type: 'hex', orientation: 'pointy', cellSize: 50, offsetX: 0, offsetY: 0, cols: 20, rows: 20 }
const map = (terrain: any = {}) => ({ grid, terrain, zones: [], notes: [], layers: {} })


function active(combatants: Combatant[], c: any = {}) {
  let s = newCombatState({ name: 'Test', combatants })
  s = act(s, { type: 'start' }, c)
  return s
}
const npc = (o: any = {}) => mk({ kind: 'npc', side: 'hostile', controller: null, ...o })
const squad = (o: any = {}) => npc({ squad: { disciplined: false }, immune: ['Stunned', 'Grapple', 'Ram', 'Knockback'], stats: { hp: 20, size: 4 }, ...o })

describe('SQUAD (Core p. 323)', () => {
  it('STRENGTH IN NUMBERS: resiste el daño de un ataque a un objetivo, no el de un área', () => {
    const sq = squad({ side: 'player', controller: 'u1' }), a = npc({ weapons: [weapon()] }), b = npc({ weapons: [weapon({ range: [{ type: 'Range', val: 10 }, { type: 'Blast', val: 1 }] })] })
    let s = active([sq, a, b]); s.turn = null; s.nextSide = 'hostile'
    s = act(s, { type: 'start_turn', id: a.id, force: true })
    s = act(s, { type: 'attack', id: a.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [sq.id] }] }, { rng: fixed(0.5) })
    expect(by(s, sq.id).hp).toBe(14) // 12 → 6
    expect(s.log.some(l => /STRENGTH IN NUMBERS/.test(l.text))).toBe(true)
    s = act(s, { type: 'damage', id: sq.id, parts: [{ type: 'Kinetic', amount: 4 }] }) // daño manual del GM: sin resistencia automática
    expect(by(s, sq.id).hp).toBe(10)
  })
  it('es inmune a STUNNED y a RAM; el GM puede forzar la condición', () => {
    const sq = squad(), p = mk()
    let s = active([p, sq])
    s = act(s, { type: 'condition', id: sq.id, condition: 'stunned', on: true })
    expect(by(s, sq.id).conditions).toHaveLength(0)
    s = act(s, { type: 'condition', id: sq.id, condition: 'stunned', on: true, force: true })
    expect(by(s, sq.id).conditions.map(c => c.id)).toEqual(['stunned'])
    s = act(s, { type: 'start_turn', id: p.id })
    expect(() => act(s, { type: 'ram', id: p.id, target: sq.id }, { viewer: { userId: 'u1', role: 'player' } })).toThrow(/inmune a RAM/)
  })
})

describe('LEGIONNAIRES (Enhanced Combat p. 66)', () => {
  const unit = (o: any = {}) => [1, 2, 3, 4].map(i => npc({ name: `L${i}`, group: { kind: 'legion', id: 'u1' }, weapons: [weapon()], ...o }))
  it('la Unit juega junta: al terminar uno empieza el siguiente y recién después cambia de bando', () => {
    const p = mk({ stats: { hp: 99 } }), L = unit()
    let s = active([p, ...L])
    s = act(s, { type: 'start_turn', id: p.id }); s = act(s, { type: 'end_turn' })
    s = act(s, { type: 'start_turn', id: L[0].id })
    expect(s.turn?.unitQueue).toEqual([L[1].id, L[2].id, L[3].id])
    s = act(s, { type: 'end_turn', next: L[2].id })
    expect(s.turn?.actorId).toBe(L[2].id)
    s = act(s, { type: 'end_turn' }); s = act(s, { type: 'end_turn' }); s = act(s, { type: 'end_turn' })
    expect(s.turn).toBeNull()
    expect(s.round).toBe(2)
  })
  it('cada Legionnaire hace una sola acción rápida: BOOST o SKIRMISH (el GM puede forzar)', () => {
    const p = mk({ stats: { hp: 99 } }), L = unit()
    let s = active([p, ...L]); s.turn = null; s.nextSide = 'hostile'
    s = act(s, { type: 'start_turn', id: L[0].id, force: true })
    expect(() => act(s, { type: 'hide', id: L[0].id })).toThrow(/LEGION/)
    expect(() => act(s, { type: 'attack', id: L[0].id, mode: 'barrage', attacks: [{ weapon: 'w1', targets: [p.id] }] })).toThrow(/LEGION/)
    s = act(s, { type: 'boost', id: L[0].id })
    expect(() => act(s, { type: 'attack', id: L[0].id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [p.id] }] })).toThrow(/una sola acción/)
    s = act(s, { type: 'hide', id: L[0].id, force: true })
  })
  it('COHESION: el que queda fuera del SENSOR RANGE de su Unit queda JAMMED en su turno', () => {
    const p = mk({ cell: '1,1', stats: { hp: 99 } })
    const L = unit({ stats: { sensors: 3 } })
    ;['5,5', '6,5', '7,5'].forEach((k, i) => { L[i].cell = k }); L[3].cell = '18,18'
    const m = map()
    let s = active([p, ...L], { map: m }); s.turn = null; s.nextSide = 'hostile'
    s = act(s, { type: 'start_turn', id: L[0].id, force: true }, { map: m })
    expect(by(s, L[3].id).conditions.map(c => c.id)).toContain('jammed')
    expect(by(s, L[0].id).conditions).toHaveLength(0)
  })
})

describe('SPEC OPS (Dustgrave p. 84)', () => {
  it('COORDINATED CARNAGE: cuando todos jugaron, uno toma un turno extra; el GM puede descartarlo', () => {
    const p = mk({ stats: { hp: 99 } }), a = npc({ group: { kind: 'specops', id: 'specops' } }), b = npc({ group: { kind: 'specops', id: 'specops' } })
    let s = active([p, a, b])
    s = act(s, { type: 'start_turn', id: p.id }); s = act(s, { type: 'end_turn' })
    s = act(s, { type: 'start_turn', id: a.id }); s = act(s, { type: 'end_turn' })
    s = act(s, { type: 'start_turn', id: b.id }); s = act(s, { type: 'end_turn' })
    expect(s.round).toBe(1)
    const v: any = viewCombat(s, gm)
    expect(v.combatants.filter((c: any) => c.remainingTurns > 0).map((c: any) => c.id).sort()).toEqual([a.id, b.id].sort())
    s = act(s, { type: 'start_turn', id: b.id, force: true }); s = act(s, { type: 'end_turn' })
    expect(s.round).toBe(2)
    // ronda 2: el GM descarta el extra
    s = act(s, { type: 'start_turn', id: a.id, force: true }); s = act(s, { type: 'end_turn' })
    s = act(s, { type: 'start_turn', id: p.id, force: true }); s = act(s, { type: 'end_turn' })
    s = act(s, { type: 'start_turn', id: b.id, force: true }); s = act(s, { type: 'end_turn' })
    expect(s.round).toBe(2)
    s = act(s, { type: 'skip_extra_turn' })
    expect(s.round).toBe(3)
  })
})

describe('armado desde el encuentro', async () => {
  const { catalog } = await import('./helpers')
  const { buildNpcCombatants } = await import('../src/combat')
  const cat = catalog()
  const u = (classId: string, o: any = {}) => ({ id: 'u-' + classId, classId, name: 'X', tier: 1 as const, templateIds: [], optionalFeatureIds: [], ...o })
  it('Legionnaires: la unidad es una Unit de 4 y solo el primero lleva el arma de apoyo', () => {
    const cs = buildNpcCombatants(u('encombat_npcc_legionnaires', { optionalFeatureIds: ['encombat_support_weapon_trait_legionnaires', 'encombat_support_weapon_legionnaires'] }), cat, 4)
    expect(cs.map(c => c.name)).toEqual(['X 1', 'X 2', 'X 3', 'X 4'])
    expect(new Set(cs.map(c => c.id)).size).toBe(4)
    expect(cs.every(c => c.group?.kind === 'legion' && c.group.id === 'u-encombat_npcc_legionnaires')).toBe(true)
    expect(cs.map(c => c.weapons.some(w => w.id === 'encombat_support_weapon_legionnaires'))).toEqual([true, false, false, false])
  })
  it('Squad y Spec Ops', () => {
    const [sq] = buildNpcCombatants(u('npcc_squad'), cat, 4)
    expect(sq.squad).toEqual({ disciplined: false })
    expect(sq.immune).toEqual(expect.arrayContaining(['Stunned', 'Ram', 'Grapple', 'Knockback']))
    const [so] = buildNpcCombatants(u('npcc_assault', { templateIds: ['dustgrave_npct_spec_ops'] }), cat, 4)
    expect(so.group).toEqual({ kind: 'specops', id: 'specops' })
  })
  it('Tags con valor por tier (RELIABLE {3/4/5} del Archer) se resuelven al tier de la unidad', () => {
    const lmg = (tier: 1 | 2 | 3) => buildNpcCombatants(u('npcc_archer', { tier }), cat, 4)[0].weapons.find(w => w.id === 'npcf_light_machine_gun_archer')!
    expect(lmg(1).tags.find(t => t.id === 'tg_reliable')?.val).toBe(3)
    expect(lmg(3).tags.find(t => t.id === 'tg_reliable')?.val).toBe(5)
  })
})
