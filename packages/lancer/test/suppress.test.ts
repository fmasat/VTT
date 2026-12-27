import { describe, expect, it } from 'vitest'
import { seededRng } from '@vtt/core'
import { applyAction, newCombatState, type Combatant, type CombatState } from '../src/combat'
import { buildDeployed, buildNpcCombatants } from '../src/combat/build'
import { catalog, unit } from './helpers'

const grid = { type: 'hex', orientation: 'pointy', cellSize: 50, offsetX: 0, offsetY: 0, cols: 20, rows: 20 }
const map = { grid, terrain: {}, zones: [], notes: [], layers: {} }
const act = (s: CombatState, a: any, rng: any = seededRng(7)) => applyAction(s, a, { viewer: { userId: 'gm', role: 'gm' }, rng, map, now: '2026-12-26T00:00:00Z' } as any).state
const npc = (classId: string, side: 'enemy' | 'ally') => { const c = buildNpcCombatants(unit(classId, { side } as any), catalog(), 4)[0]; c.revealed = true; return c }
const by = (s: CombatState, id: string) => s.combatants.find(c => c.id === id)!
const impaired = (s: CombatState, id: string) => by(s, id).conditions.some(c => c.id === 'impaired')
const next = (s: CombatState, id: string) => act(s.turn ? act(s, { type: 'end_turn' }) : s, { type: 'start_turn', id, force: true })

/** Archer en 9,5 y objetivo en 5,5, con el Archer en su turno. */
function setup(extra: Combatant[] = []) {
  const archer = npc('npcc_archer', 'enemy'), t = npc('npcc_assault', 'ally')
  archer.cell = '9,5'; t.cell = '5,5'
  const s = act(newCombatState({ name: 'T', combatants: [archer, t, ...extra] }), { type: 'start' })
  return { s: next(s, archer.id), a: archer.id, t: t.id, gun: archer.weapons[0].key }
}
const suppressed = () => { const x = setup(); return { ...x, s: next(act(x.s, { type: 'suppress', id: x.a, target: x.t }), x.t) } }

describe('Archer (Core p. 288)', () => {
  it('SUPPRESS deja IMPAIRED al objetivo y gasta una acción rápida', () => {
    const { s, a, t } = setup(), s2 = act(s, { type: 'suppress', id: a, target: t })
    expect(impaired(s2, t)).toBe(true); expect(s2.turn!.quickUsed).toBe(1)
  })
  it('MOVING TARGET interrumpe el movimiento, ataca con SUPERIOR SENTINEL y termina SUPPRESS', () => {
    const { s, a, t, gun } = suppressed()
    let s2 = act(s, { type: 'move', id: t, to: '5,6' })
    expect(s2.pending[0]).toMatchObject({ kind: 'overwatch', opportunities: [{ combatantId: a, weaponKeys: [], movingTarget: [gun] }] })
    expect(by(s2, t).cell).toBe('5,5')
    s2 = act(s2, { type: 'respond', pendingId: s2.pending[0].id, id: a, choice: 'moving_target', weapon: gun })
    expect(s2.log.some(e => e.kind === 'attack' && e.text.includes('SUPERIOR SENTINEL'))).toBe(true)
    expect(by(s2, t).cell).toBe('5,6'); expect(impaired(s2, t)).toBe(false); expect(s2.suppress).toEqual([])
    expect(by(s2, a).reactionsUsed).toContain('MOVING TARGET')
  })
  it('pasar no gasta la reacción ni termina SUPPRESS; con DISENGAGE no se ofrece', () => {
    const { s, a, t } = suppressed()
    let s2 = act(s, { type: 'move', id: t, to: '5,6' })
    s2 = act(s2, { type: 'respond', pendingId: s2.pending[0].id, id: a, choice: 'pass' })
    expect(by(s2, t).cell).toBe('5,6'); expect(impaired(s2, t)).toBe(true); expect(by(s2, a).reactionsUsed).toEqual([])
    const s3 = act(act(s, { type: 'disengage', id: t }), { type: 'move', id: t, to: '5,6' })
    expect(s3.pending).toEqual([])
  })
  it('termina si el objetivo daña al Archer, si el Archer queda JAMMED o como acción libre', () => {
    const { s, a, t } = suppressed(), gun = by(s, t).weapons.find(w => w.range.some(r => r.type === 'Range' && r.val >= 4))!.key
    const hit = act(s, { type: 'attack', id: t, mode: 'skirmish', attacks: [{ weapon: gun, targets: [a] }] }, () => 0.9)
    expect(by(hit, a).hp).toBeLessThan(by(s, a).hp); expect(impaired(hit, t)).toBe(false)
    expect(impaired(act(s, { type: 'condition', id: a, condition: 'jammed', on: true }), t)).toBe(false)
    expect(impaired(act(next(s, a), { type: 'suppress_end', id: a, force: true }), t)).toBe(false)
  })
  it('un IMPAIRED de otra causa sigue cuando termina SUPPRESS', () => {
    const { s, a, t } = setup()
    const s2 = act(act(s, { type: 'condition', id: t, condition: 'impaired', on: true }), { type: 'suppress', id: a, target: t })
    expect(impaired(act(s2, { type: 'suppress_end', id: a }), t)).toBe(true)
  })
  it('ataca a un dron enemigo', () => {
    const owner = npc('npcc_assault', 'ally'), d = buildDeployed(owner, { kind: 'drone', name: 'Dron' }); d.cell = '6,5'
    const { s, a, gun } = setup([d])
    const s2 = act(s, { type: 'attack', id: a, mode: 'skirmish', attacks: [{ weapon: gun, targets: [d.id] }] }, () => 0.9)
    expect(by(s2, d.id).statuses).toContain('destroyed')
  })
})
