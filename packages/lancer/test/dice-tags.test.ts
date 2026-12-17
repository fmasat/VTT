import { describe, expect, it } from 'vitest'
import { seededRng } from '@vtt/core'
import { applyAction, manualRng, newCombatState, queryCombat, type Combatant, type CombatState } from '../src/combat'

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


/** Dados físicos: corre la acción con los resultados cargados y devuelve qué dados pidió (como el servidor con 428). */
function manual(s: CombatState, a: any, faces: number[], c: any = {}) {
  const rng = manualRng(faces)
  try { const res = applyAction(s, a, ctx({ ...c, rng })); return { state: rng.missing.length ? null : res.state, asked: rng.missing.map(d => d.label) } }
  catch (e: any) { if (!e.diceBarrier) throw e; return { state: null, asked: rng.missing.map(d => d.label) } }
}

describe('Dados físicos: STRUCTURE y STRESS en dos pasos', () => {
  const mounted = () => mk({ stats: { structure: 4 }, structure: 4, weapons: [weapon()] })
  it('al perder STRUCTURE pide primero solo la tabla; System Trauma solo si el resultado lo requiere (p. 80)', () => {
    const t = mounted(); const s = active([t]); const dmg = { type: 'damage', id: t.id, parts: [{ type: 'Kinetic', amount: 15 }] }
    const r1 = manual(s, dmg, [])
    expect(r1.asked).toHaveLength(1); expect(r1.asked[0]).toMatch(/tabla de STRUCTURE/)
    const r2 = manual(s, dmg, [3])   // 2–4: System Trauma → recién ahora pide su dado
    expect(r2.asked).toHaveLength(1); expect(r2.asked[0]).toMatch(/System Trauma/)
    const r3 = manual(s, dmg, [3, 2])
    expect(r3.state && by(r3.state, t.id).pendingChoices[0]?.kind).toBe('trauma_mount')
    const r4 = manual(s, dmg, [6])   // Glancing Blow: no hace falta otro dado
    expect(r4.asked).toEqual([])
    expect(by(r4.state!, t.id).conditions.map(c => c.id)).toContain('impaired')
  })
  it('al perder STRESS pide primero solo la tabla de sobrecalentamiento (p. 81)', () => {
    const t = mk({ stats: { heatcap: 6, stress: 4 }, stress: 4 }); const s = active([t]); const heat = { type: 'damage', id: t.id, parts: [{ type: 'Heat', amount: 7 }] }
    const r1 = manual(s, heat, [])
    expect(r1.asked).toHaveLength(1); expect(r1.asked[0]).toMatch(/sobrecalentamiento/)
    const r2 = manual(s, heat, [5])
    expect(r2.asked).toEqual([]); expect(by(r2.state!, t.id).conditions.map(c => c.id)).toContain('impaired')
  })
})

describe('SMART y SEEKING (p. 105)', () => {
  const wall = () => { const terrain: any = {}; for (const k of ['7,2', '8,2', '7,3', '8,3', '7,4', '8,4']) terrain[k] = { marks: [], structure: 3 }; return map(terrain) }
  it('SMART ataca contra E-DEFENSE; sin E-DEFENSE cuenta 8', () => {
    const t = mk({ stats: { evasion: 30, edef: 5 } }), a = mk({ kind: 'npc', side: 'hostile', controller: null, weapons: [weapon({ attackBonus: 0, tags: [{ id: 'tg_smart' }] })] })
    let s = active([t, a]); s.turn = null; s.nextSide = 'hostile'
    s = act(s, { type: 'start_turn', id: a.id, force: true })
    const res = applyAction(s, { type: 'attack', id: a.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [t.id] }] }, ctx({ rng: fixed(0.5) }))
    expect(res.events.some(e => e.kind === 'attack' && /vs E-DEF 5 → impacta/.test(e.text))).toBe(true)
  })
  it('SEEKING ataca sin línea de visión e ignora cobertura; la consulta de objetivos lo muestra así', () => {
    const m = wall()
    const a = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '2,3', weapons: [weapon({ tags: [{ id: 'tg_seeking' }] }), weapon({ key: 'w2' })] }), t = mk({ cell: '11,3' })
    let s = active([a, t], { map: m }); s.turn = null; s.nextSide = 'hostile'
    s = act(s, { type: 'start_turn', id: a.id, force: true }, { map: m })
    const q = (w: string) => (queryCombat as any)(s, { type: 'targets', id: a.id, weapon: w }, ctx({ map: m })).find((x: any) => x.id === t.id)
    expect(q('w1')).toMatchObject({ los: true, cover: 'none' })
    expect(q('w2')).toMatchObject({ los: false })
    expect(() => act(s, { type: 'attack', id: a.id, mode: 'skirmish', attacks: [{ weapon: 'w2', targets: [t.id] }] }, { map: m })).toThrow(/línea de visión/)
    const res = applyAction(s, { type: 'attack', id: a.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [t.id] }] }, ctx({ map: m, rng: fixed(0.5) }))
    expect(res.events.some(e => e.kind === 'attack' && /impacta|falla/.test(e.text))).toBe(true)
  })
})
