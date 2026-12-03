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

import { proposeEffects } from '../src/combat'

function active(combatants: Combatant[], c: any = {}) { let s = newCombatState({ name: 'Test', combatants }); s = act(s, { type: 'start' }, c); return s }

describe('propuestas a partir del texto oficial', () => {
  it('salvación con efectos si falla y mitad si salva', () => {
    const p = proposeEffects('All characters within a Blast 1 area must pass an Agility save or take 1d6 Explosive damage. On a success, they take half damage.')
    expect(p).toHaveLength(1)
    expect(p[0]).toMatchObject({ kind: 'save', checked: true, save: { skill: 'agi', halfOnSuccess: true, effects: [{ kind: 'damage', amount: '1d6', damageType: 'Explosive' }] } })
  })
  it('valores por tier de NPC, empujes y estados', () => {
    const p = proposeEffects('A character within range 2 must pass a Hull save or take {4/5/6} Kinetic damage, be pushed 5 spaces directly away from the Goliath, and knocked Prone.', { tier: 3 })
    expect(p[0].save?.effects.map(e => [e.kind, e.amount ?? e.status])).toEqual([['damage', 6], ['status', 'prone'], ['knockback', 5]])
  })
  it('condición con duración y efectos diferidos o condicionales desmarcados', () => {
    expect(proposeEffects('Your target becomes Shredded until the end of the current turn.')[0]).toMatchObject({ kind: 'condition', condition: 'shredded', checked: true })
    const t = proposeEffects('On a success, the target takes {1/2/3} heat immediately and then a further 4 Heat at the start of the Witch\'s next turn.', { tier: 2 })
    expect(t.map(e => [e.amount, e.checked])).toEqual([[2, true], [4, false]])
    expect(proposeEffects('When you Brace, you become Invisible until the end of your next turn.')[0]).toMatchObject({ kind: 'status', status: 'invisible', target: 'self', checked: false })
  })
  it('no confunde resistencias ni inmunidades con daño', () => {
    expect(proposeEffects('The Squad has Resistance to all damage and is Immune to Grapple, Ram, Knockback, and Stunned.')).toEqual([])
  })
})

describe('apply_effects (confirmados por el jugador o el GM)', () => {
  it('aplica daño, condición, overshield y salvación con las reglas del motor', () => {
    const a = mk({ systems: [{ key: 's0', id: 'x', name: 'Hex', kind: 'system', effect: 'must pass a Hull save or be knocked Prone.', tags: [], uses: null, maxUses: null, recharge: null, charged: true, destroyed: false }] as any })
    const t = mk({ kind: 'npc', side: 'hostile', controller: null, stats: { armor: 1, hull: 0 } })
    let s = active([a, t])
    const q: any = queryCombat(s, { type: 'effects', id: a.id, key: 's0', part: 'effect' }, ctx())
    expect(q.proposals[0].kind).toBe('save')
    s = act(s, { type: 'apply_effects', id: a.id, source: 'Prueba', effects: [
      { kind: 'damage', targetId: t.id, amount: 5, damageType: 'Kinetic' },
      { kind: 'condition', targetId: t.id, condition: 'jammed', until: 'next' },
      { kind: 'overshield', targetId: a.id, amount: 4 },
      { ...q.proposals[0], targetId: t.id, saveTarget: 30 }
    ] }, { rng: fixed(0) })
    expect(by(s, t.id).hp).toBe(11) // 5 − ARMOR 1
    expect(by(s, t.id).conditions.map(c => c.id)).toContain('jammed')
    expect(by(s, a.id).overshield).toBe(4)
    expect(by(s, t.id).statuses).toContain('prone') // falló la salvación (d20 = 1)
  })
  it('un jugador solo aplica efectos de lo que controla', () => {
    const a = mk(), b = mk({ controller: 'u2' })
    const s = active([a, b])
    expect(() => act(s, { type: 'apply_effects', id: b.id, effects: [{ kind: 'heal', targetId: b.id, amount: 3 }] }, { viewer: { userId: 'u1', role: 'player' } })).toThrow()
  })
})
