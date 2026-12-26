import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { seededRng } from '@vtt/core'
import { describe, expect, it } from 'vitest'
import { PcCatalog, buildPcCombatant, emptyPilot, exportPilot, importPilot, loadDataset, normalizePilot, validatePilot } from '../src'
import { applyAction, manualRng, mechCondition, newCombatState, type Combatant, type CombatState } from '../src/combat'
import { DATA } from './helpers'

const AR = 'ms_armament_redundancy'
const storage = createSqliteStorage(':memory:')
storage.content.upsertMany(loadDataset(DATA))
const cat = new PcCatalog(storage.content)
const pilot = (systems: string[] = [AR], extra: any = {}) => normalizePilot({
  ...emptyPilot(), name: 'Oda', callsign: 'Oda',
  mechs: [{ id: 'mech-1', name: 'Raijin', frameId: 'mf_standard_pattern_i_everest', notes: '', weapons: [{ mount: 'm0', slot: 0, id: 'mw_assault_rifle' }], systems, ...extra }]
})
const build = (p = pilot()) => { const c = buildPcCombatant('p1', p, cat, 'u1') as Combatant; c.deployed = true; return c }
const ctx = (rng: any = seededRng(7)) => ({ viewer: { userId: 'gm', role: 'gm' as const }, rng, map: null, now: '2026-12-26T00:00:00Z' })
const act = (s: CombatState, a: any, rng?: any) => applyAction(s, a, ctx(rng) as any).state
/** Pierde 1 STRUCTURE con las caras dadas (tabla, y si hace falta System Trauma). */
const hit = (c: Combatant, faces: number[]) => { let s = newCombatState({ name: 'T', combatants: [c] }); s = act(s, { type: 'start' }); return act(s, { type: 'damage', id: c.id, parts: [{ type: 'Kinetic', amount: c.hp, ap: true }] }, manualRng(faces)) }
const sys = (c: Combatant) => c.systems.find(s => s.id === AR)!

describe('Armament Redundancy (Dustgrave p. 72)', () => {
  it('un mecha importado de COMP/CON lo reconoce, disponible desde LL0', () => {
    const out: any = exportPilot('p1', pilot(), cat); delete out.data.vtt
    const p = importPilot(JSON.parse(JSON.stringify(out)), cat)
    expect(p.mechs[0].systems).toEqual([AR])
    const issues = validatePilot(p, cat).mechs[0].issues.map((i: any) => i.code)
    expect(issues).not.toContain('system_missing'); expect(issues).not.toContain('system_unlicensed')
    expect(cat.system(AR)).toMatchObject({ sp: 1, source: 'GMS' })
  })
  it('evita la destrucción de armas y queda gastado hasta la FULL REPAIR', () => {
    const c = build(); expect(sys(c)).toMatchObject({ uses: 1, maxUses: 1 })
    let s = hit(c, [3, 2]); const ch = s.combatants[0].pendingChoices[0]
    expect(ch.kind).toBe('trauma_mount')
    s = act(s, { type: 'resolve_choice', id: c.id, choiceId: ch.id, redundancy: true })
    const a = s.combatants[0]
    expect(a.weapons.some(w => w.destroyed)).toBe(false); expect(a.pendingChoices).toEqual([]); expect(sys(a).uses).toBe(0)
    // el próximo combate de la misión lo encuentra gastado; sin `condition` (FULL REPAIR) vuelve
    const next = build(pilot([AR], { condition: mechCondition(a) })); expect(sys(next).uses).toBe(0)
    const s2 = hit(next, [3, 3, 2]), ch2 = s2.combatants[0].pendingChoices[0]
    expect(() => act(s2, { type: 'resolve_choice', id: next.id, choiceId: ch2.id, redundancy: true })).toThrow(/FULL REPAIR/)
  })
  it('es opcional: se puede elegir perder el montaje', () => {
    const c = build(); let s = hit(c, [3, 2])
    s = act(s, { type: 'resolve_choice', id: c.id, choiceId: s.combatants[0].pendingChoices[0].id, mount: 'm0' })
    expect(s.combatants[0].weapons[0].destroyed).toBe(true); expect(sys(s.combatants[0]).uses).toBe(1)
  })
  it('no es objetivo válido de destrucción de sistemas', () => {
    const c = build() // único sistema: la destrucción pasa al montaje (p. 80)
    expect(hit(c, [3, 5]).combatants[0].pendingChoices[0].kind).toBe('trauma_mount')
    const d = build(pilot([AR, 'ms_eva_module'])); const s = hit(d, [3, 5]), ch = s.combatants[0].pendingChoices[0]
    expect(ch.kind).toBe('trauma_system')
    expect(() => act(s, { type: 'resolve_choice', id: d.id, choiceId: ch.id, system: sys(d).key })).toThrow(/inválido/)
    expect(() => act(s, { type: 'resolve_choice', id: d.id, choiceId: ch.id, redundancy: true })).toThrow(/solo evita/)
  })
})
