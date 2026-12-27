import { describe, expect, it } from 'vitest'
import { applyAction, newCombatState, viewCombat, type Combatant, type CombatState } from '../src/combat'

const stats = (o: any = {}) => ({ hp: 15, armor: 0, evasion: 8, edef: 8, speed: 4, sensors: 10, save: 10, heatcap: 6, size: 1, structure: 4, stress: 4, repcap: 4, techAttack: 0, attackBonus: 0, hull: 0, agi: 0, sys: 0, eng: 0, tierBonus: 1, ...o })
const mk = (id: string, o: any = {}): Combatant => {
  const s = stats(o.stats)
  return {
    id, kind: 'npc', side: 'hostile', name: id, controller: null, label: '', ref: {}, tags: [], hp: s.hp, heat: 0, structure: s.structure, stress: s.stress, repairs: 0, burn: 0, overshield: 0, cp: false, overchargeCount: 0,
    statuses: [], conditions: [], resist: [], immune: [], weapons: [], systems: [], cell: null, deployed: true, revealed: true, scanned: false, activations: 1, turnsThisRound: 0, turnCount: 0, reactionsUsed: [], lastReactionTurn: null,
    braceUntilTurn: null, bolsterUntilTurn: null, meltdownAtTurn: null, pendingChoices: [], dangerousCheckedRound: null, notes: '', ...o, stats: s
  } as Combatant
}
const weapon = (o: any = {}) => ({ key: 'w1', id: 'w', name: 'Rifle', size: 'Main', wtype: 'Rifle', mount: 'm0', tags: [], range: [{ type: 'Range', val: 5 }], damage: [{ type: 'Kinetic', val: 3 }], attackBonus: null, accuracy: 0, loaded: true, uses: null, maxUses: null, recharge: null, charged: true, destroyed: false, effect: '', onHit: '', ...o })
const logic = { key: 's1', id: 'npcf_predatory_logic_witch', name: 'PREDATORY LOGIC', kind: 'tech', effect: 'texto', tags: [{ id: 'tg_quick_tech' }, { id: 'tg_recharge', val: 6 }], uses: null, maxUses: null, recharge: 6, charged: true, destroyed: false, attackBonus: 2, accuracy: 0, techType: 'Quick' }
const map = { grid: { type: 'hex', orientation: 'pointy', cellSize: 50, offsetX: 0, offsetY: 0, cols: 20, rows: 20 }, terrain: {}, zones: [], notes: [], layers: {} }
const gm = { userId: 'gm', role: 'gm' as const }, player = { userId: 'u1', role: 'player' as const }
const act = (s: CombatState, a: any, o: any = {}) => applyAction(s, a, { viewer: gm, rng: () => 0.9, map, now: '2026-12-26T00:00:00Z', ...o } as any).state
const by = (s: CombatState, id: string) => s.combatants.find(c => c.id === id)!

function setup(x: any = {}, rng = () => 0.9) {
  const pc = mk('PJ', { kind: 'pc', side: 'player', controller: 'u1', cell: '6,5', weapons: [weapon(), weapon({ key: 'w2', name: 'Cañón', tags: [{ id: 'tg_loading' }] }), weapon({ key: 'w3', name: 'Descargada', loaded: false }), weapon({ key: 'w4', name: 'Super', size: 'Superheavy' }), weapon({ key: 'w5', name: 'Ordnance', tags: [{ id: 'tg_ordnance' }] }), weapon({ key: 'w6', name: 'Mortero', range: [{ type: 'Range', val: 5 }, { type: 'Blast', val: 1 }] })], ...x })
  let s = newCombatState({ name: 'T', combatants: [mk('Witch', { cell: '2,5', systems: [structuredClone(logic)] }), pc, mk('Aliado', { side: 'player', cell: '9,5' }), mk('Lejos', { side: 'player', cell: '17,5' })] })
  s = act(s, { type: 'start' }); s = act(s, { type: 'start_turn', id: 'Witch', force: true })
  return act(s, { type: 'tech', id: 'Witch', mode: 'quick', options: [{ option: 'system', system: 's1', target: 'PJ' }] }, { rng })
}
const respond = (s: CombatState, o: any, c: any = {}) => act(s, { type: 'respond', pendingId: s.pending[0].id, choice: 'attack', ...o }, c)

describe('PREDATORY LOGIC (Witch, Core Rulebook)', () => {
  it('al impactar ofrece las armas usables del objetivo, sin SUPERHEAVY ni ORDNANCE', () => {
    const s = setup()
    expect(s.pending.map(p => p.kind)).toEqual(['forced_attack'])
    expect((viewCombat(s, gm).pending[0] as any).weapons.map((w: any) => w.key)).toEqual(['w1', 'w2', 'w6'])
    expect((viewCombat(s, player).pending[0] as any).weapons).toBeNull()
  })
  it('ataca el objetivo con el arma elegida: daño al elegido, costo del arma y reacción gastada, sin gastar acciones', () => {
    const before = setup(), s = respond(before, { weapon: 'w2', targets: ['Aliado'] })
    expect(by(s, 'Aliado').hp).toBe(12)
    expect(by(s, 'PJ').weapons.find(w => w.key === 'w2')!.loaded).toBe(false)
    expect(by(s, 'PJ').lastReactionTurn).toBe(s.turnSeq)
    expect(s.pending).toEqual([]); expect(s.turn!.quickUsed).toBe(before.turn!.quickUsed)
  })
  it('puede atacar a la propia Witch y respeta el alcance del arma', () => {
    const s = setup()
    expect(by(respond(s, { weapon: 'w1', targets: ['Witch'] }), 'Witch').hp).toBe(12)
    expect(() => respond(s, { weapon: 'w1', targets: ['Lejos'] })).toThrow(/llega a 5/)
    expect(() => respond(s, { weapon: 'w1', targets: ['PJ'] })).toThrow()
    expect(() => respond(s, { weapon: 'w4', targets: ['Aliado'] })).toThrow(/no se puede usar/)
  })
  it('arma de área: usa el centro elegido', () => {
    const s = respond(setup(), { weapon: 'w6', targets: ['Aliado'], aim: '9,5' })
    expect(by(s, 'Aliado').hp).toBe(12)
  })
  it('solo elige quien controla a la Witch', () => {
    expect(() => respond(setup(), { weapon: 'w1', targets: ['Aliado'] }, { viewer: player })).toThrow(/No controlás/)
  })
  it('si falla, o el objetivo no puede reaccionar, no hay ataque', () => {
    expect(setup({}, () => 0).pending).toEqual([])
    expect(setup({ conditions: [{ id: 'jammed', untilEndOfTurn: null }] }).pending).toEqual([])
    expect(setup({ weapons: [] }).pending).toEqual([])
  })
  it('se puede resolver sin ataque (quien elige o el GM)', () => {
    const s = setup()
    expect(respond(s, { choice: 'pass' }).pending).toEqual([])
    expect(act(s, { type: 'skip_pending' }).pending).toEqual([])
  })
  it('Mimic Mesh interrumpe el ataque forzado y después se resuelve', () => {
    let s = setup()
    by(s, 'Lejos').side = 'hostile'; by(s, 'Lejos').marks = { mimic: 'Aliado' }
    s = respond(s, { weapon: 'w1', targets: ['Aliado'] })
    expect(s.pending[0].kind).toBe('interrupt')
    s = act(s, { type: 'respond', pendingId: s.pending[0].id, choice: 'pass' })
    expect(by(s, 'Aliado').hp).toBe(12)
  })
})
