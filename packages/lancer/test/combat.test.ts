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

describe('Daño (p. 67)', () => {
  it('ARMOR resta una vez por fuente: 12 de daño con ARMOR 2 deja 5 de 15 HP', () => {
    const t = mk({ stats: { armor: 2 } }), a = mk({ kind: 'npc', side: 'hostile', controller: null, weapons: [weapon()] })
    let s = active([t, a])
    s.turn = null; s.nextSide = 'hostile'
    s = act(s, { type: 'start_turn', id: a.id, force: true })
    s = act(s, { type: 'attack', id: a.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [t.id] }] }, { rng: fixed(0.5) })
    // el PJ puede hacer BRACE: queda pendiente y elige no hacerlo
    expect(s.pending[0]?.kind).toBe('brace')
    s = act(s, { type: 'respond', pendingId: s.pending[0].id, choice: 'take' })
    expect(by(s, t.id).hp).toBe(5)
  })
  it('EXPOSED duplica antes de ARMOR y RESISTANCE: 5 de energía → 10 − 2 = 8 → 4', () => {
    const t = mk({ stats: { armor: 2 }, statuses: ['exposed'], resist: ['Energy'] })
    let s = active([t])
    s = act(s, { type: 'damage', id: t.id, parts: [{ type: 'Energy', amount: 5 }] })
    expect(by(s, t.id).hp).toBe(11)
  })
  it('Structure: 15 HP y 3 STRUCTURE con 20 de daño → 2 STRUCTURE y 10 HP (p. 80)', () => {
    const t = mk({ stats: { structure: 4 }, structure: 3 })
    let s = active([t])
    s = act(s, { type: 'damage', id: t.id, parts: [{ type: 'Kinetic', amount: 20 }] }, { rng: fixed(0.99) }) // d6 = 6: Glancing Blow
    expect(by(s, t.id).structure).toBe(2)
    expect(by(s, t.id).hp).toBe(10)
    expect(by(s, t.id).conditions.map(c => c.id)).toContain('impaired')
  })
  it('NPC de 1 STRUCTURE queda destruido a 0 HP (p. 281)', () => {
    const t = mk({ kind: 'npc', side: 'hostile', stats: { structure: 1, stress: 1 } })
    let s = active([t])
    s = act(s, { type: 'damage', id: t.id, parts: [{ type: 'Kinetic', amount: 15 }] })
    expect(by(s, t.id).statuses).toContain('destroyed')
  })
  it('Burn: dos impactos de 2 → 4 de daño y 4 marcado; si falla ENGINEERING, 4 más al final del turno (p. 67)', () => {
    const t = mk({ stats: { hp: 30 } })
    let s = active([t])
    s = act(s, { type: 'damage', id: t.id, parts: [{ type: 'Burn', amount: 2 }] })
    s = act(s, { type: 'damage', id: t.id, parts: [{ type: 'Burn', amount: 2 }] })
    expect(by(s, t.id).hp).toBe(26); expect(by(s, t.id).burn).toBe(4)
    s = act(s, { type: 'start_turn', id: t.id })
    s = act(s, { type: 'end_turn' }, { rng: fixed(0) }) // d20 = 1: falla
    expect(by(s, t.id).hp).toBe(22); expect(by(s, t.id).burn).toBe(4)
  })
})

describe('Calor (p. 81)', () => {
  it('pasar el HEAT CAP: 1 stress, se limpia y queda el excedente', () => {
    const t = mk({ heat: 5 })
    let s = active([t])
    s = act(s, { type: 'damage', id: t.id, parts: [{ type: 'Heat', amount: 3 }] }, { rng: fixed(0.99) })
    expect(by(s, t.id).stress).toBe(3); expect(by(s, t.id).heat).toBe(1)
  })
  it('NPC de 1 stress: EXPOSED en lugar del chequeo (p. 281)', () => {
    const t = mk({ kind: 'npc', side: 'hostile', stats: { stress: 1, heatcap: 4 } })
    let s = active([t])
    s = act(s, { type: 'damage', id: t.id, parts: [{ type: 'Heat', amount: 5 }] })
    expect(by(s, t.id).statuses).toContain('exposed'); expect(by(s, t.id).stress).toBe(1)
  })
  it('OVERCHARGE: 1 de calor la primera vez y da una acción rápida extra (p. 73)', () => {
    const t = mk({ weapons: [weapon({ attackBonus: null })] })
    let s = active([t])
    s = act(s, { type: 'start_turn', id: t.id })
    s = act(s, { type: 'overcharge', id: t.id })
    expect(by(s, t.id).heat).toBe(1)
    s = act(s, { type: 'hide', id: t.id, force: true })
    s = act(s, { type: 'boost', id: t.id })
    s = act(s, { type: 'boost', id: t.id }) // repetida gracias a OVERCHARGE
    expect(() => act(s, { type: 'boost', id: t.id })).toThrow()
  })
})

describe('Turnos (p. 60)', () => {
  it('juegan primero los jugadores y se alterna; la ronda siguiente empieza el otro bando', () => {
    const p1 = mk(), p2 = mk(), e1 = mk({ kind: 'npc', side: 'hostile', controller: null, activations: 2 })
    let s = active([p1, p2, e1])
    expect(() => act(s, { type: 'start_turn', id: e1.id })).toThrow(/jugadores/)
    s = act(s, { type: 'start_turn', id: p1.id }); s = act(s, { type: 'end_turn' })
    expect(s.nextSide).toBe('hostile')
    s = act(s, { type: 'start_turn', id: e1.id }); s = act(s, { type: 'end_turn' })
    s = act(s, { type: 'start_turn', id: p2.id }); s = act(s, { type: 'end_turn' })
    expect(s.nextSide).toBe('hostile') // los jugadores ya no tienen turnos: sigue el NPC con su segunda activación
    s = act(s, { type: 'start_turn', id: e1.id }); s = act(s, { type: 'end_turn' })
    expect(s.round).toBe(2); expect(s.nextSide).toBe('player')
  })
  it('una condición "hasta el fin de su próximo turno" dura hasta el fin del turno siguiente del afectado', () => {
    const p1 = mk()
    let s = active([p1])
    s = act(s, { type: 'start_turn', id: p1.id })
    s = act(s, { type: 'condition', id: p1.id, condition: 'impaired', on: true })
    s = act(s, { type: 'end_turn' })
    expect(by(s, p1.id).conditions.length).toBe(1)
    s = act(s, { type: 'start_turn', id: p1.id }); s = act(s, { type: 'end_turn' })
    expect(by(s, p1.id).conditions.length).toBe(0)
  })
  it('un jugador no controla personajes ajenos', () => {
    const p1 = mk({ controller: 'u1' }), p2 = mk({ controller: 'u2' })
    const s = active([p1, p2])
    expect(() => applyAction(s, { type: 'start_turn', id: p2.id }, ctx({ viewer: { userId: 'u1', role: 'player' } }))).toThrow(/controlás/)
  })
})

describe('Mapa: movimiento, línea de visión, cobertura y reacciones', () => {
  it('terreno difícil cuesta 2 y el enganche detiene el movimiento (p. 62)', () => {
    const p1 = mk({ cell: '2,5' }), e1 = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '6,5' })
    const m = map({ '3,5': { marks: ['difficult'] } })
    const s = active([p1, e1], { map: m })
    const reach = (queryCombat as any)(s, { type: 'reach', id: p1.id, budget: 4 }, ctx({ map: m })).cells
    expect(reach.find((c: any) => c.cell === '3,5').cost).toBe(2)
    expect(reach.find((c: any) => c.cell === '5,5').stop).toBe(true)
  })
  it('estructura adyacente al objetivo da cobertura dura; más alta que ambos corta la línea de visión (p. 66)', () => {
    const a = mk({ cell: '2,5' }), b = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '8,5' })
    const s = active([a, b], { map: map({ '7,5': { marks: [], structure: 1 } }) })
    expect((queryCombat as any)(s, { type: 'los', from: a.id, to: b.id }, ctx({ map: map({ '7,5': { marks: [], structure: 1 } }) })).cover).toBe('hard')
    const wall = map({ '5,5': { marks: [], structure: 3 }, '5,4': { marks: [], structure: 3 }, '4,6': { marks: [], structure: 3 }, '5,6': { marks: [], structure: 3 }, '4,4': { marks: [], structure: 3 } })
    expect((queryCombat as any)(s, { type: 'los', from: a.id, to: b.id }, ctx({ map: wall })).los).toBe(false)
  })
  it('OVERWATCH: moverse dentro de la THREAT deja la reacción pendiente y se resuelve antes de mover (p. 73)', () => {
    const p1 = mk({ cell: '5,5', stats: { hp: 40 } }), e1 = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '6,5', weapons: [weapon({ range: [{ type: 'Threat', val: 1 }], wtype: 'Melee', damage: [{ type: 'Kinetic', val: 5 }] })] })
    const m = map()
    let s = active([p1, e1], { map: m })
    s = act(s, { type: 'start_turn', id: p1.id }, { map: m })
    s = act(s, { type: 'move', id: p1.id, to: '3,5' }, { map: m })
    expect(s.pending[0].kind).toBe('overwatch')
    s = act(s, { type: 'respond', pendingId: s.pending[0].id, id: e1.id, choice: 'overwatch', weapon: 'w1' }, { map: m, rng: fixed(0.5) })
    const brace = s.pending.find(p => p.kind === 'brace')! // el PJ puede hacer BRACE contra el OVERWATCH
    expect(by(s, p1.id).cell).toBe('5,5')                 // todavía no se movió
    s = act(s, { type: 'respond', pendingId: brace.id, choice: 'take' }, { map: m })
    expect(s.pending.length).toBe(0)
    expect(by(s, p1.id).hp).toBe(35)
    expect(by(s, p1.id).cell).toBe('3,5')
  })
  it('BRACE: resistencia al daño del ataque y turno restringido después (p. 73)', () => {
    const t = mk({ stats: { hp: 40 } }), a = mk({ kind: 'npc', side: 'hostile', controller: null, weapons: [weapon({ damage: [{ type: 'Kinetic', val: 9 }] })] })
    let s = active([t, a]); s.nextSide = 'hostile'
    s = act(s, { type: 'start_turn', id: a.id, force: true })
    s = act(s, { type: 'attack', id: a.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [t.id] }] }, { rng: fixed(0.5) })
    s = act(s, { type: 'respond', pendingId: s.pending[0].id, choice: 'brace' })
    expect(by(s, t.id).hp).toBe(35) // 9 → 5 (mitad redondeando hacia arriba)
    s = act(s, { type: 'end_turn' })
    s = act(s, { type: 'start_turn', id: t.id })
    expect(s.turn!.braceRestricted).toBe(true)
    expect(() => act(s, { type: 'stabilize', id: t.id, secondary: 'reload' })).toThrow(/BRACE/)
  })
  it('BRACE: el turno siguiente no hay movimiento estándar, pero BOOST (la acción rápida) sí mueve (p. 73)', () => {
    const t = mk({ stats: { hp: 40 }, cell: '2,5' }), a = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '9,5', weapons: [weapon({ damage: [{ type: 'Kinetic', val: 9 }] })] })
    const m = map()
    let s = active([t, a], { map: m }); s.nextSide = 'hostile'
    s = act(s, { type: 'start_turn', id: a.id, force: true }, { map: m })
    s = act(s, { type: 'attack', id: a.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [t.id] }] }, { map: m, rng: fixed(0.5) })
    s = act(s, { type: 'respond', pendingId: s.pending[0].id, choice: 'brace' }, { map: m })
    s = act(s, { type: 'end_turn' }, { map: m })
    s = act(s, { type: 'start_turn', id: t.id }, { map: m })
    expect(() => act(s, { type: 'move', id: t.id, to: '3,5' }, { map: m })).toThrow(/BRACE/)
    s = act(s, { type: 'boost', id: t.id }, { map: m })
    s = act(s, { type: 'move', id: t.id, to: '3,5' }, { map: m })
    expect(by(s, t.id).cell).toBe('3,5')
    expect(() => act(s, { type: 'boost', id: t.id }, { map: m })).toThrow(/BRACE/) // una sola acción rápida
  })
  describe('el GM quita un BRACE marcado por error', () => {
    const braced = () => {
      const t = mk({ stats: { hp: 40 }, cell: '2,5' }), a = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '9,5', weapons: [weapon({ damage: [{ type: 'Kinetic', val: 9 }] })] })
      const m = map()
      let s = active([t, a], { map: m }); s.nextSide = 'hostile'
      s = act(s, { type: 'start_turn', id: a.id, force: true }, { map: m })
      s = act(s, { type: 'attack', id: a.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [t.id] }] }, { map: m, rng: fixed(0.5) })
      s = act(s, { type: 'respond', pendingId: s.pending[0].id, choice: 'brace' }, { map: m })
      return { s, t, m }
    }
    const off = (s: any, id: string, m: any) => act(s, { type: 'status', id, status: 'braced', on: false }, { map: m })
    it('antes de su turno: devuelve la reacción y el turno siguiente es normal', () => {
      const { s: s0, t, m } = braced()
      let s = off(s0, t.id, m)
      expect(by(s, t.id)).toMatchObject({ braceUntilTurn: null, reactionsUsed: [], lastReactionTurn: null })
      s = act(s, { type: 'end_turn' }, { map: m })
      s = act(s, { type: 'start_turn', id: t.id }, { map: m })
      expect(s.turn).toMatchObject({ braceRestricted: false, standardLeft: by(s, t.id).stats.speed })
    })
    it('en su turno: devuelve movimiento y acciones, pero no la rápida que ya gastó', () => {
      const { s: s0, t, m } = braced()
      let s = act(s0, { type: 'end_turn' }, { map: m })
      s = act(s, { type: 'start_turn', id: t.id }, { map: m })
      s = act(s, { type: 'boost', id: t.id }, { map: m })
      s = off(s, t.id, m)
      expect(s.turn).toMatchObject({ braceRestricted: false, standardLeft: by(s, t.id).stats.speed, quickUsed: 1 })
      expect(() => act(s, { type: 'stabilize', id: t.id, secondary: 'reload' }, { map: m })).toThrow(/acción completa/)
    })
    it('si la marca ya se había quitado sin devolver nada, ponerla y sacarla destraba el turno', () => {
      const { s: s0, t, m } = braced()
      let s = act(s0, { type: 'end_turn' }, { map: m })
      s = act(s, { type: 'start_turn', id: t.id }, { map: m })
      by(s, t.id).statuses = []
      s = act(s, { type: 'status', id: t.id, status: 'braced', on: true }, { map: m })
      s = off(s, t.id, m)
      expect(() => act(s, { type: 'stabilize', id: t.id, secondary: 'reload' }, { map: m })).not.toThrow()
    })
  })
})

describe('Giro del token (solo visual)', () => {
  it('se guarda entre 0 y 359, no va al registro y el jugador solo gira lo suyo, también sin tener el turno', () => {
    const p1 = mk(), e1 = mk({ kind: 'npc', side: 'hostile', controller: null })
    const s = active([p1, e1]), u1 = { viewer: { userId: 'u1', role: 'player' as const } }
    const t = act(s, { type: 'adjust', id: p1.id, patch: { rotation: -60 } }, u1)
    expect(by(t, p1.id).rotation).toBe(300)
    expect(t.log.length).toBe(s.log.length)
    expect(by(act(t, { type: 'adjust', id: p1.id, patch: { rotation: 360 } }), p1.id).rotation).toBe(0)
    expect(() => act(s, { type: 'adjust', id: e1.id, patch: { rotation: 60 } }, u1)).toThrow()
    expect(() => act(s, { type: 'adjust', id: p1.id, patch: { rotation: 'x' } })).toThrow('Giro inválido')
  })
})

describe('Vista de jugador', () => {
  it('sin SCAN no ve los números de los NPC ni los no revelados', () => {
    const p1 = mk(), e1 = mk({ kind: 'npc', side: 'hostile', controller: null, revealed: true }), e2 = mk({ kind: 'npc', side: 'hostile', controller: null, revealed: false })
    const s = active([p1, e1, e2])
    const v = viewCombat(s, { userId: 'u1', role: 'player' })
    expect(v.combatants.map((c: any) => c.id)).toEqual([p1.id, e1.id])
    expect(v.combatants[1].hp).toBeNull()
    expect((v.combatants[1] as any).health).toBe('healthy')
  })
})

describe('Fase 4 (ampliación): huellas, áreas, vuelo, pilotos, GRAPPLE', () => {
  it('SIZE 2 ocupa 3 hexes (triángulo) y SIZE 3 ocupa 7 (p. 59); el alcance se mide de borde a borde', () => {
    const big = mk({ cell: '5,5', stats: { size: 2 } }), huge = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '10,5', stats: { size: 3 } })
    const m = map(); const s = active([big, huge], { map: m })
    expect((queryCombat as any)(s, { type: 'footprint', id: big.id }, ctx({ map: m })).cells.length).toBe(3)
    expect((queryCombat as any)(s, { type: 'footprint', id: huge.id }, ctx({ map: m })).cells.length).toBe(7)
    expect(() => act(s, { type: 'place', id: big.id, cell: '9,5' }, { map: m })).toThrow(/huella/)
    const los = (queryCombat as any)(s, { type: 'los', from: big.id, to: huge.id }, ctx({ map: m }))
    expect(los.distance).toBeLessThan(5)
  })
  it('CONE 3 empieza con 1 de ancho y se abre; LINE 3 son 3 casillas en línea recta (p. 64)', () => {
    const a = mk({ cell: '5,5' }); const m = map(); const s = active([a], { map: m })
    const cone = (queryCombat as any)(s, { type: 'area', id: a.id, pattern: 'Cone', val: 3, aim: '8,5' }, ctx({ map: m })).cells
    const line = (queryCombat as any)(s, { type: 'area', id: a.id, pattern: 'Line', val: 3, aim: '9,5' }, ctx({ map: m })).cells
    expect(line).toEqual(['6,5', '7,5', '8,5'])
    expect(cone).toContain('6,5'); expect(cone).toContain('8,5'); expect(cone.length).toBeGreaterThan(4); expect(cone).not.toContain('5,4')
  })
  it('vuelo: pasa por encima de una obstrucción en línea recta y es inmune a PRONE (p. 63)', () => {
    const a = mk({ cell: '2,5', stats: { speed: 5 } })
    const m = map({ '3,5': { marks: ['obstruction'] }, '3,4': { marks: ['obstruction'] }, '3,6': { marks: ['obstruction'] } })
    let s = active([a], { map: m })
    s = act(s, { type: 'start_turn', id: a.id }, { map: m })
    expect(() => act(s, { type: 'move', id: a.id, to: '5,5' }, { map: m })).toThrow()
    s = act(s, { type: 'fly', id: a.id, on: true, altitude: 1 }, { map: m })
    s = act(s, { type: 'move', id: a.id, to: '5,5', altitude: 2 }, { map: m })
    expect(by(s, a.id)).toMatchObject({ cell: '5,5', altitude: 2, flying: true })
  })
  it('piloto: DISMOUNT al lado; si el mecha cae, el piloto tiene su propio turno (p. 71, 74)', () => {
    const mech = mk({ cell: '5,5' }), pilot = mk({ kind: 'pilot', stats: { size: 0.5, hp: 6, heatcap: 0 }, deployed: false, mounted: true, activations: 0, linkId: mech.id })
    mech.linkId = pilot.id; mech.mounted = true
    const m = map(); let s = active([mech, pilot], { map: m })
    s = act(s, { type: 'start_turn', id: mech.id }, { map: m })
    s = act(s, { type: 'dismount', id: mech.id }, { map: m })
    expect(by(s, pilot.id)).toMatchObject({ mounted: false, deployed: true })
    expect(by(s, pilot.id).cell).not.toBeNull()
    expect(() => act(s, { type: 'boost', id: mech.id }, { map: m })).toThrow(/piloto/)
    s = act(s, { type: 'end_turn' }, { map: m })
    s = act(s, { type: 'status', id: mech.id, status: 'destroyed', on: true }, { map: m })
    s = act(s, { type: 'start_turn', id: pilot.id, force: true }, { map: m })
    expect(s.turn!.actorId).toBe(pilot.id)
  })
  it('GRAPPLE: el más grande arrastra al agarrado; se puede soltar (p. 69)', () => {
    const a = mk({ cell: '5,5', stats: { size: 2, speed: 4 }, weapons: [] }), b = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '5,7' })
    const m = map(); let s = active([a, b], { map: m })
    s = act(s, { type: 'start_turn', id: a.id }, { map: m })
    s = act(s, { type: 'grapple', id: a.id, target: b.id }, { map: m, rng: fixed(0.99) })
    expect(s.grapples!.length).toBe(1)
    s = act(s, { type: 'move', id: a.id, to: '2,5' }, { map: m })
    expect(s.grapples!.length).toBe(1)                    // sigue adyacente: lo arrastró
    s = act(s, { type: 'grapple_end', id: a.id }, { map: m })
    expect(s.grapples!.length).toBe(0)
  })
  it('explosión del reactor: AGILITY check contra 10 (regla de la mesa) a quienes estén a 2', () => {
    const a = mk({ cell: '5,5', stress: 1, meltdownAtTurn: 1 }), b = mk({ cell: '6,5', stats: { hp: 30 } })
    const m = map(); let s = active([a, b], { map: m })
    s = act(s, { type: 'start_turn', id: a.id }, { map: m })
    s = act(s, { type: 'end_turn' }, { map: m, rng: fixed(0.99) })
    expect(by(s, a.id).statuses).toContain('destroyed')
    expect(s.log.some(e => /AGILITY check \(explosión del reactor\).* vs 10/.test(e.text))).toBe(true)
  })
})

describe('Rasgos automatizados: AVALANCHE CHARGE', () => {
  const avalanche = { key: 's1', id: 'npcf_avalanche_charge_berserker', name: 'AVALANCHE CHARGE', kind: 'trait', effect: '', tags: [{ id: 'tg_recharge', val: 5 }, { id: 'tg_quick_action' }], uses: null, maxUses: null, recharge: 5, charged: true, destroyed: false }
  it('se mueve en línea recta hasta SPEED sin OVERWATCH y ataca a un adyacente al azar con la Chain Axe', () => {
    const b = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '2,5', stats: { speed: 4 }, systems: [avalanche as any], weapons: [weapon({ key: 'axe', name: 'Chain Axe', wtype: 'Melee', range: [{ type: 'Threat', val: 1 }], damage: [{ type: 'Kinetic', val: 6 }] })] })
    const p = mk({ cell: '7,5', stats: { hp: 20 }, weapons: [weapon({ range: [{ type: 'Threat', val: 3 }, { type: 'Range', val: 10 }] })] })
    const m = map(); let s = active([b, p], { map: m })
    s = act(s, { type: 'start_turn', id: b.id, force: true }, { map: m })
    const q = (queryCombat as any)(s, { type: 'charge', id: b.id, system: 's1' }, ctx({ map: m }))
    expect(q.cells.map((x: any) => x.cell)).toContain('6,5')
    expect(q.cells.map((x: any) => x.cell)).not.toContain('5,4')   // no es línea recta desde 2,5
    s = act(s, { type: 'charge', id: b.id, system: 's1', to: '6,5' }, { map: m, rng: fixed(0.99) })
    expect(s.pending.some(x => x.kind === 'overwatch')).toBe(false) // ignora reacciones
    expect(by(s, b.id).cell).toBe('6,5')
    expect(by(s, b.id).systems[0].charged).toBe(false)
    expect(s.log.some(e => /AVALANCHE CHARGE: el objetivo al azar es C\d+/.test(e.text) || /Chain Axe/.test(e.text))).toBe(true)
    s = act(s, { type: 'skip_pending' }, { map: m })
    expect(() => act(s, { type: 'charge', id: b.id, system: 's1', to: '6,5' }, { map: m })).toThrow(/Recharge/)
  })
})

describe('Cobertura dura y BURST por SIZE', () => {
  it('pegado a un edificio alto recibe cobertura dura desde el otro lado; desde el costado libre está flanqueado (p. 66)', () => {
    const terrain: any = {}; for (const k of ['7,2', '8,2', '7,3', '8,3', '7,4', '8,4']) terrain[k] = { marks: [], structure: 3 }
    const m = map(terrain)
    const a = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '2,3' }), t = mk({ cell: '9,3' }), f = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '14,3' })
    const s = active([a, t, f], { map: m })
    expect((queryCombat as any)(s, { type: 'los', from: a.id, to: t.id }, ctx({ map: m }))).toMatchObject({ los: true, cover: 'hard' })
    expect((queryCombat as any)(s, { type: 'los', from: f.id, to: t.id }, ctx({ map: m })).cover).toBe('none')
    // detrás del edificio sin estar pegado: sin línea de visión, pero un ARCING igual tiene que lidiar con cobertura blanda
    const behind = mk({ cell: '11,3' }), s2 = active([a, behind], { map: m })
    expect((queryCombat as any)(s2, { type: 'los', from: a.id, to: behind.id }, ctx({ map: m }))).toMatchObject({ los: false, cover: 'soft' })
  })
  it('BURST 1 de un SIZE 2 cubre más casillas que el de un SIZE 1 (p. 64)', () => {
    const big = mk({ cell: '5,5', stats: { size: 2 }, weapons: [weapon({ range: [{ type: 'Burst', val: 1 }] })] }), small = mk({ cell: '12,5', weapons: [weapon({ range: [{ type: 'Burst', val: 1 }] })] })
    const m = map(); const s = active([big, small], { map: m })
    const A = (queryCombat as any)(s, { type: 'area', id: big.id, weapon: 'w1' }, ctx({ map: m })).cells.length
    const B = (queryCombat as any)(s, { type: 'area', id: small.id, weapon: 'w1' }, ctx({ map: m })).cells.length
    expect(B).toBe(6); expect(A).toBeGreaterThan(B)
    const tpl = (queryCombat as any)(s, { type: 'template', pattern: 'Burst', val: 1, origin: '5,5' }, ctx({ map: m })).cells.length
    expect(tpl).toBe(A + 3)   // la plantilla desde el token incluye su huella
  })
  it('la consulta de objetivos devuelve los modificadores automáticos (cobertura, LOCK ON)', () => {
    const terrain: any = { '6,5': { marks: ['soft_cover'] } }
    const m = map(terrain)
    const a = mk({ cell: '2,5', weapons: [weapon()] }), t = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '7,5', conditions: [{ id: 'lock_on', untilEndOfTurn: false } as any] })
    const s = active([a, t], { map: m })
    const r = (queryCombat as any)(s, { type: 'targets', id: a.id, weapon: 'w1' }, ctx({ map: m })).find((x: any) => x.id === t.id)
    expect(r.mods.map((x: any) => x.label)).toEqual(expect.arrayContaining(['cobertura blanda', 'consume LOCK ON']))
    expect(r.net).toBe(0)
  })
})

describe('Iniciativa y secciones de estructura', () => {
  it('los NPC sin mostrar y los refuerzos sin desplegar no tienen turno hasta que aparecen', () => {
    const p = mk(), hid = mk({ kind: 'npc', side: 'hostile', controller: null, revealed: false }), reinf = mk({ kind: 'npc', side: 'hostile', controller: null, deployed: false })
    let s = active([p, hid, reinf])
    expect(() => act(s, { type: 'start_turn', id: hid.id, force: true })).toThrow()
    expect(() => act(s, { type: 'start_turn', id: reinf.id, force: true })).toThrow()
    s = act(s, { type: 'reveal', id: hid.id, revealed: true })
    expect(act(s, { type: 'start_turn', id: hid.id, force: true }).turn?.actorId).toBe(hid.id)
  })
  it('una sección de 2 hexes tiene 20 HP y EVASION 5 (p. 67); al romperse se recalcula la línea de visión', () => {
    const wallCells = ['5,3', '5,4', '5,5', '5,6', '5,7']
    const m = map(Object.fromEntries(wallCells.map(k => [k, { marks: [], structure: 3 }])))
    const a = mk({ cell: '2,5', weapons: [weapon({ damage: [{ type: 'Kinetic', val: 25 }] })] }), b = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '8,5' })
    let s = active([a, b], { map: m })
    expect((queryCombat as any)(s, { type: 'los', from: a.id, to: b.id }, ctx({ map: m })).los).toBe(false)
    s = act(s, { type: 'section_add', name: 'Brecha', cells: ['5,5', '5,4'] }, { map: m })
    const sec = s.combatants.find(c => c.section)!
    expect(sec.stats.hp).toBe(20); expect(sec.stats.evasion).toBe(5); expect(sec.activations).toBe(0)
    expect(() => act(s, { type: 'section_add', cells: ['5,5'] }, { map: m })).toThrow()
    expect(() => act(s, { type: 'section_add', cells: ['1,1'] }, { map: m })).toThrow()
    s = act(s, { type: 'start_turn', id: a.id, force: true }, { map: m })
    s = act(s, { type: 'attack', id: a.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [sec.id] }] }, { map: m, rng: fixed(0.5) })
    expect(by(s, sec.id).statuses).toContain('destroyed')
    expect(s.breaches?.[0].cells).toEqual(['5,5', '5,4'])
    expect((queryCombat as any)(s, { type: 'los', from: a.id, to: b.id }, ctx({ map: m })).los).toBe(true)
  })
  it('un hueco de H2 deja pasar y ver a SIZE 1 pero no a SIZE 3', () => {
    const wallCells = ['5,3', '5,4', '5,5', '5,6', '5,7']
    const m = map(Object.fromEntries(wallCells.map(k => [k, { marks: [], structure: 5 }])))
    const a = mk({ cell: '2,5' }), b = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '8,5' }), big = mk({ cell: '2,9', stats: { size: 3 } })
    let s = active([a, b, big], { map: m })
    s = act(s, { type: 'section_add', name: 'Hueco', cells: ['5,5', '5,4', '5,6'], breach: 2 }, { map: m })
    const sec = s.combatants.find(c => c.section)!
    expect(sec.section?.breach).toBe(2)
    s = { ...s, combatants: s.combatants.filter(c => c.id !== sec.id), breaches: [{ id: sec.id, name: 'Hueco', cells: ['5,5', '5,4', '5,6'], height: 2 }] }
    expect((queryCombat as any)(s, { type: 'los', from: a.id, to: b.id }, ctx({ map: m })).los).toBe(true)
    const reach = (queryCombat as any)(s, { type: 'reach', id: a.id, budget: 4 }, ctx({ map: m })).cells.map((c: any) => c.cell)
    expect(reach).toContain('5,5')
    const reachBig = (queryCombat as any)(s, { type: 'reach', id: big.id, budget: 6 }, ctx({ map: m })).cells.map((c: any) => c.cell)
    expect(reachBig).not.toContain('5,5')
  })
})

describe('Niebla de guerra (herramienta del GM, no regla del manual)', () => {
  it('los jugadores no ven a un hostil detrás de un muro alto; el GM sí; lo explorado se recuerda', () => {
    // muro de altura 3 en toda la columna 5; PJ en 2,5; hostil en 8,5 (tapado) y otro en 2,9 (a la vista)
    const wall: any = {}; for (let r = 0; r < 20; r++) wall[`5,${r}`] = { marks: [], elevation: 0, structure: 3 }
    const m = map(wall)
    const pc = mk({ cell: '2,5' }), hidden = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '8,5' }), open = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '2,9' })
    let s = newCombatState({ name: 'Niebla', combatants: [pc, hidden, open] })
    s = act(s, { type: 'settings', fog: true }, { map: m })
    expect(s.fog?.visible).toContain('2,9')
    expect(s.fog?.visible).not.toContain('8,5')
    expect(s.fog?.visible).toContain('5,5')            // el muro mismo se ve
    const player = viewCombat(s, { userId: 'u1', role: 'player' })
    expect(player.combatants.map((c: any) => c.id)).toEqual([pc.id, open.id])
    expect(player.fog?.visible.length).toBeGreaterThan(0)
    expect(viewCombat(s, gm).combatants).toHaveLength(3)
    // el PJ cruza al otro lado: ahora ve al hostil y lo de antes queda explorado
    s.combatants.find(c => c.id === pc.id)!.cell = '7,5'
    s = act(s, { type: 'note', text: 'avanza' }, { map: m })
    expect(s.fog?.visible).toContain('8,5')
    expect(s.fog?.explored).toContain('2,9')
    // al apagarla desaparece
    s = act(s, { type: 'settings', fog: false }, { map: m })
    expect(s.fog).toBeUndefined()
    expect(viewCombat(s, { userId: 'u1', role: 'player' }).fog).toBeNull()
  })
})

describe('SKIRMISH y BARRAGE por montajes (p. 70–71)', () => {
  const W = (key: string, mount: string, size = 'Main', o: any = {}) => weapon({ key, name: key, mount, size, damage: [{ type: 'Kinetic', val: 2 }], ...o })
  const setup = (weapons: any[]) => {
    const t = mk({ kind: 'npc', side: 'hostile', controller: null, stats: { hp: 100 } }), a = mk({ weapons })
    let s = active([a, t]); s.turn = null; s.nextSide = 'player'
    s = act(s, { type: 'start_turn', id: a.id, force: true })
    return { s, a, t }
  }
  const atk = (s: CombatState, a: Combatant, t: Combatant, mode: string, keys: string[], bonus = false) =>
    act(s, { type: 'attack', id: a.id, mode, attacks: keys.map(k => ({ weapon: k, targets: [t.id] })), options: bonus ? { bonusDamage: [{ type: 'Kinetic', val: 3 }] } : {} }, { rng: fixed(0.5) })
  it('SKIRMISH: principal + AUXILIARY del mismo montaje; el auxiliar no suma bonus', () => {
    const { s, a, t } = setup([W('m', 'm0'), W('x', 'm0', 'Auxiliary')])
    const s2 = atk(s, a, t, 'skirmish', ['m', 'x'], true)
    expect(by(s2, t.id).hp).toBe(100 - (2 + 3) - 2)
  })
  it('SKIRMISH: dos montajes o una SUPERHEAVY → error', () => {
    const { s, a, t } = setup([W('m', 'm0'), W('n', 'm1'), W('sh', 'm2', 'Superheavy')])
    expect(() => atk(s, a, t, 'skirmish', ['m', 'n'])).toThrow(/un solo montaje/)
    expect(() => atk(s, a, t, 'skirmish', ['sh'])).toThrow(/SUPERHEAVY/)
  })
  it('BARRAGE: dos montajes con su auxiliar extra (4 armas) es válido; un tercer montaje no', () => {
    const { s, a, t } = setup([W('m', 'm0'), W('x', 'm0', 'Auxiliary'), W('n', 'm1', 'Auxiliary'), W('y', 'm1', 'Auxiliary'), W('z', 'm2')])
    const s2 = atk(s, a, t, 'barrage', ['m', 'x', 'n', 'y'], true)
    expect(by(s2, t.id).hp).toBe(100 - 2 * (2 + 3) - 2 * 2)   // bonus solo en las dos principales
    expect(() => atk(s, a, t, 'barrage', ['m', 'n', 'z'])).toThrow(/dos montajes/)
  })
  it('Mismo montaje sin AUXILIARY → error; SUPERHEAVY en BARRAGE va sola', () => {
    const { s, a, t } = setup([W('m', 'm0'), W('h', 'm0', 'Heavy'), W('sh', 'm1', 'Superheavy'), W('n', 'm2')])
    expect(() => atk(s, a, t, 'barrage', ['m', 'h'])).toThrow(/AUXILIARY/)
    expect(() => atk(s, a, t, 'barrage', ['sh', 'n'])).toThrow(/SUPERHEAVY/)
    expect(by(atk(s, a, t, 'barrage', ['sh']), t.id).hp).toBe(98)
  })
})

describe('RELIABLE (p. 105)', () => {
  const setup = (o: any = {}) => {
    const t = mk({ kind: 'npc', side: 'hostile', controller: null, stats: { hp: 20, evasion: 30 }, ...o }), a = mk({ weapons: [weapon({ attackBonus: 0, tags: [{ id: 'tg_reliable', val: 3 }] })] })
    let s = active([a, t]); s.turn = null; s.nextSide = 'player'
    s = act(s, { type: 'start_turn', id: a.id, force: true })
    return { s, a, t }
  }
  it('si el ataque falla, igual hace el daño RELIABLE', () => {
    const { s, a, t } = setup()
    const s2 = act(s, { type: 'attack', id: a.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [t.id] }] }, { rng: fixed(0.5) })
    expect(by(s2, t.id).hp).toBe(17)
  })
  it('también cuando falla por INVISIBLE', () => {
    const { s, a, t } = setup({ statuses: ['invisible'], stats: { hp: 20, evasion: 1 } })
    const s2 = act(s, { type: 'attack', id: a.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [t.id] }] }, { rng: fixed(0) }) // d2 = 1: falla por INVISIBLE
    expect(by(s2, t.id).hp).toBe(17)
  })
})

describe('STUNNED (p. 78)', () => {
  it('EVASION máxima 5 al atacar y en la vista de la mesa', () => {
    const t = mk({ kind: 'npc', side: 'hostile', controller: null, stats: { hp: 20, evasion: 12 } }), a = mk({ weapons: [weapon({ attackBonus: 0, damage: [{ type: 'Kinetic', val: 4 }] })] })
    let s = active([a, t]); s.turn = null; s.nextSide = 'player'
    s = act(s, { type: 'condition', id: t.id, condition: 'stunned', on: true })
    expect((viewCombat(s, gm).combatants.find(c => c.id === t.id) as any).effectiveEvasion).toBe(5)
    s = act(s, { type: 'start_turn', id: a.id, force: true })
    s = act(s, { type: 'attack', id: a.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [t.id] }] }, { rng: fixed(0.25) }) // d20 = 6 ≥ 5
    expect(by(s, t.id).hp).toBe(16)
  })
})

describe('Movimiento otorgado por rasgos (PROWL, STEP, BOOST libre)', () => {
  const sys = (id: string, tags: any[] = [{ id: 'tg_quick_action' }], o: any = {}) => ({ key: 's1', id, name: id, kind: 'system', effect: 'texto', tags, uses: null, maxUses: null, recharge: null, charged: true, destroyed: false, ...o })
  const setup = (system: any, o: any = {}) => {
    const sp = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '2,5', stats: { speed: 4 }, systems: [system], ...o })
    const p = mk({ cell: '15,15' })
    const m = map(); let s = active([sp, p], { map: m })
    s = act(s, { type: 'start_turn', id: sp.id, force: true }, { map: m })
    return { s, sp, m }
  }
  it('PROWL: mueve hasta SPEED sin gastar el movimiento estándar y queda HIDDEN', () => {
    const { s, sp, m } = setup(sys('npcf_prowl_specter'))
    const q = (queryCombat as any)(s, { type: 'charge', id: sp.id, system: 's1' }, ctx({ map: m }))
    expect(q.kind).toBe('move'); expect(q.distance).toBe(4)
    expect(q.cells.map((x: any) => x.cell)).toContain('5,5')
    const s2 = act(s, { type: 'charge', id: sp.id, system: 's1', to: '5,5' }, { map: m })
    expect(by(s2, sp.id).cell).toBe('5,5')
    expect(by(s2, sp.id).statuses).toContain('hidden')
    expect(s2.turn!.standardLeft).toBe(s.turn!.standardLeft)   // el movimiento normal sigue disponible
    expect(s2.turn!.quickUsed).toBe(1)
    const s3 = act(s2, { type: 'move', id: sp.id, to: '7,5' }, { map: m })
    expect(by(s3, sp.id).cell).toBe('7,5')
  })
  it('STEP: teletransporte con línea de visión hasta 50; fuera de alcance no', () => {
    const { s, sp, m } = setup(sys('npcf_step_specter'))
    const s2 = act(s, { type: 'charge', id: sp.id, system: 's1', to: '18,18' }, { map: m })
    expect(by(s2, sp.id).cell).toBe('18,18')
    expect(s2.log.some(e => /se teletransporta/.test(e.text))).toBe(true)
  })
  it('BOOST otorgado: SLOWED no puede; un rasgo opcional se puede usar sin moverse', () => {
    const { s, sp, m } = setup(sys('npcf_swift_monstrosity', [{ id: 'tg_free_action' }]), { conditions: [{ id: 'slowed', until: 'manual' }] })
    expect(() => act(s, { type: 'charge', id: sp.id, system: 's1', to: '4,5' }, { map: m })).toThrow(/SLOWED/)
    const o = setup(sys('ows_battering_ram_marine'))
    const s3 = act(o.s, { type: 'charge', id: o.sp.id, system: 's1', to: '2,5' }, { map: o.m })
    expect(by(s3, o.sp.id).cell).toBe('2,5')
    expect(s3.log.some(e => /omite el movimiento/.test(e.text))).toBe(true)
  })
})

describe('Movimiento de aliados, reposicionar y talentos', () => {
  const sys = (id: string, tags: any[] = [{ id: 'tg_quick_action' }]): any => ({ key: 's1', id, name: id, kind: 'system', effect: 'texto', tags, uses: null, maxUses: null, recharge: null, charged: true, destroyed: false })
  it('QUICK MARCH: elige al aliado y su casilla; mueve al aliado, no a quien lo usa', () => {
    const cmd = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '2,5', systems: [sys('npcf_quick_march_commander')] })
    const al = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '4,5', stats: { speed: 4 } }), p = mk({ cell: '15,15' })
    const m = map(); let s = active([cmd, al, p], { map: m })
    s = act(s, { type: 'start_turn', id: cmd.id, force: true }, { map: m })
    const q = (queryCombat as any)(s, { type: 'charge', id: cmd.id, system: 's1', target: al.id }, ctx({ map: m }))
    expect(q.cells.map((x: any) => x.cell)).toContain('8,5')
    expect(() => act(s, { type: 'charge', id: cmd.id, system: 's1', moves: [{ target: p.id, to: '14,15' }] }, { map: m })).toThrow(/aliado/)
    const s2 = act(s, { type: 'charge', id: cmd.id, system: 's1', moves: [{ target: al.id, to: '8,5' }] }, { map: m })
    expect(by(s2, al.id).cell).toBe('8,5'); expect(by(s2, cmd.id).cell).toBe('2,5')
  })
  it('TELEFRAG: reposiciona a cualquier casilla libre y consume la acción', () => {
    const op = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '2,5', systems: [sys('npcf_telefrag_operator')] }), p = mk({ cell: '15,15' })
    const m = map(); let s = active([op, p], { map: m })
    s = act(s, { type: 'start_turn', id: op.id, force: true }, { map: m })
    const s2 = act(s, { type: 'charge', id: op.id, system: 's1', to: '12,5' }, { map: m })
    expect(by(s2, op.id).cell).toBe('12,5'); expect(s2.turn!.quickUsed).toBe(1)
  })
  it('Talentos: Lunge aparece con Hunter I y se usa como movimiento libre', () => {
    const pc = mk({ cell: '2,5', talents: [{ id: 't_hunter', rank: 1 }] } as any), e = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '15,15' })
    const m = map(); let s = active([pc, e], { map: m })
    s = act(s, { type: 'start_turn', id: pc.id }, { map: m })
    const v: any = viewCombat(s, ctx({ map: m }) as any)
    expect(v.combatants.find((c: any) => c.id === pc.id).moveOptions.map((o: any) => o.key)).toContain('lunge')
    const s2 = act(s, { type: 'bonus_move', id: pc.id, key: 'lunge', to: '5,5' }, { map: m })
    expect(by(s2, pc.id).cell).toBe('5,5'); expect(s2.turn!.standardLeft).toBe(s.turn!.standardLeft)
    expect(() => act(s, { type: 'bonus_move', id: pc.id, key: 'fold_knife', to: '3,5' }, { map: m })).toThrow()
  })
})

describe('Talentos y armas de movimiento (criterios de la mesa)', () => {
  const melee = (o: any = {}) => weapon({ key: 'w2', id: 'aux', name: 'Cuchillo', size: 'Auxiliary', wtype: 'Melee', range: [{ type: 'Threat', val: 1 }], damage: [{ type: 'Kinetic', val: 1 }], ...o })
  const npc = (o: any = {}) => mk({ kind: 'npc', side: 'hostile', controller: null, ...o })
  const begin = (cs: Combatant[], id: string, m = map()) => { let s = active(cs, { map: m }); s = act(s, { type: 'start_turn', id, force: true }, { map: m }); return { s, m } }
  const offers = (s: CombatState, id: string) => s.log.filter((e: any) => e.ref?.moveOffer?.actorId === id).flatMap((e: any) => e.ref.moveOffer.keys)
  it('Lockbreaker antes del SKIRMISH: se mueve 2 y después ataca; con "antes" no se vuelve a ofrecer', () => {
    const pc = mk({ cell: '2,5', talents: [{ id: 't_skirmisher', rank: 2 }], weapons: [weapon({ damage: [{ type: 'Kinetic', val: 1 }] })] } as any), e = npc({ cell: '9,5' })
    const { s, m } = begin([pc, e], pc.id)
    const s2 = act(s, { type: 'attack', id: pc.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [e.id] }], lockbreaker: { when: 'before', to: '4,5' } }, { map: m, rng: fixed(0.5) })
    expect(by(s2, pc.id).cell).toBe('4,5'); expect(offers(s2, pc.id)).not.toContain('lockbreaker')
    const s3 = act(s, { type: 'attack', id: pc.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [e.id] }], lockbreaker: { when: 'after' } }, { map: m, rng: fixed(0.5) })
    expect(offers(s3, pc.id)).toContain('lockbreaker')
  })
  it('Lunge: primero el arma de rango, después vuela hacia el objetivo y resuelve el melee; 1/round', () => {
    const pc = mk({ cell: '2,5', talents: [{ id: 't_hunter', rank: 1 }], weapons: [weapon({ damage: [{ type: 'Kinetic', val: 1 }] }), melee()] } as any), e = npc({ cell: '6,5' })
    const { s, m } = begin([pc, e], pc.id)
    const q = (queryCombat as any)(s, { type: 'targets', id: pc.id, weapon: 'w2', lunge: true }, ctx({ map: m }))
    expect(q.find((x: any) => x.id === e.id).inRange).toBe(true)
    expect(() => act(s, { type: 'attack', id: pc.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [e.id] }, { weapon: 'w2', targets: [e.id] }] }, { map: m, rng: fixed(0.5) })).toThrow(/THREAT/)
    const s2 = act(s, { type: 'attack', id: pc.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [e.id] }, { weapon: 'w2', targets: [e.id] }], lunge: true }, { map: m, rng: fixed(0.5) })
    expect(by(s2, pc.id).cell).toBe('5,5')
    const txt = s2.log.map(e2 => e2.text), iR = txt.findIndex(t => /con Rifle/.test(t)), iL = txt.findIndex(t => /por Lunge/.test(t)), iM = txt.findIndex(t => /con Cuchillo/.test(t))
    expect(iR).toBeLessThan(iL); expect(iL).toBeLessThan(iM)
    expect(by(s2, pc.id).usedRound?.lunge).toBe(s2.round)
  })
  it('Afterburners: solo después de un BOOST volando; +1d6 de movimiento y la mitad de calor hacia arriba', () => {
    const pc = mk({ cell: '2,5', flying: true, altitude: 1, talents: [{ id: 't_ace', rank: 2 }] } as any), e = npc({ cell: '15,15' })
    const { s, m } = begin([pc, e], pc.id)
    expect(() => act(s, { type: 'afterburners', id: pc.id }, { map: m })).toThrow(/BOOST/)
    const s2 = act(s, { type: 'boost', id: pc.id }, { map: m })
    expect(offers(s2, pc.id)).toContain('afterburners')
    const s3 = act(s2, { type: 'afterburners', id: pc.id }, { map: m, rng: fixed(0.5) })   // d6 = 4
    expect(s3.turn!.boostLeft).toBe(s2.turn!.boostLeft + 4); expect(by(s3, pc.id).heat).toBe(2)
    expect(() => act(s3, { type: 'afterburners', id: pc.id }, { map: m })).toThrow()
  })
  it('Unstoppable Force: línea recta atravesando a un personaje de su SIZE, 1d3+3 de calor, 1/round', () => {
    const pc = mk({ cell: '2,5', talents: [{ id: 't_juggernaut', rank: 3 }], stats: { heatcap: 20 } } as any), e = npc({ cell: '3,5' })
    const { s, m } = begin([pc, e], pc.id)
    const s2 = act(s, { type: 'boost', id: pc.id }, { map: m })
    const s3 = act(s2, { type: 'bonus_move', id: pc.id, key: 'unstoppable', to: '6,5' }, { map: m, rng: fixed(0.5) })
    expect(by(s3, pc.id).cell).toBe('6,5'); expect(by(s3, pc.id).heat).toBe(5)
    expect(s3.log.some(e2 => /HULL o quedar PRONE/.test(e2.text))).toBe(true)
    expect(() => act(s3, { type: 'bonus_move', id: pc.id, key: 'unstoppable', to: '6,6' }, { map: m })).toThrow(/1\/round/)
  })
  it('Fold Knife solo se ofrece con crítico; Acrobatics cuando un ataque falla a quien vuela', () => {
    const pc = mk({ cell: '2,5', weapons: [melee({ id: 'mw_fold_knife', key: 'w1', size: 'Auxiliary' })] }), e = npc({ cell: '3,5', stats: { hp: 30 } })
    const { s, m } = begin([pc, e], pc.id)
    expect(offers(act(s, { type: 'attack', id: pc.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [e.id] }] }, { map: m, rng: fixed(0.5) }), pc.id)).not.toContain('fold_knife')
    expect(offers(act(s, { type: 'attack', id: pc.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [e.id] }] }, { map: m, rng: fixed(0.99) }), pc.id)).toContain('fold_knife')
    const ace = mk({ cell: '2,5', flying: true, altitude: 1, talents: [{ id: 't_ace', rank: 1 }] } as any), h2 = npc({ cell: '6,5', weapons: [weapon({ attackBonus: 0 })] })
    const o = begin([ace, h2], h2.id)
    const s2 = act(o.s, { type: 'attack', id: h2.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [ace.id] }] }, { map: o.m, rng: fixed(0) })
    expect(offers(s2, ace.id)).toContain('acrobatics')
  })
  it('Supersonic: nominar (rápida); al terminar el turno del nominado se ofrece volar a su lado', () => {
    const pc = mk({ cell: '2,5', flying: true, altitude: 1, talents: [{ id: 't_ace', rank: 3 }] } as any), e = npc({ cell: '5,5' })
    let { s, m } = begin([pc, e], pc.id)
    s = act(s, { type: 'nominate', id: pc.id, key: 'supersonic', target: e.id }, { map: m })
    s = act(s, { type: 'end_turn' }, { map: m })
    s = act(s, { type: 'start_turn', id: e.id, force: true }, { map: m }); s = act(s, { type: 'end_turn' }, { map: m })
    expect(offers(s, pc.id)).toContain('supersonic')
    const q = (queryCombat as any)(s, { type: 'bonus_reach', id: pc.id, key: 'supersonic' }, ctx({ map: m }))
    expect(q.cells.map((x: any) => x.cell)).toContain('4,5'); expect(q.cells.map((x: any) => x.cell)).not.toContain('3,5')
    s = act(s, { type: 'bonus_move', id: pc.id, key: 'supersonic', to: '4,5' }, { map: m })
    expect(by(s, pc.id).cell).toBe('4,5')
  })
  it('Mastermind se ofrece al perder HIDDEN', () => {
    const pc = mk({ cell: '2,5', statuses: ['hidden'], talents: [{ id: 't_infiltrator', rank: 3 }] } as any), e = npc({ cell: '15,15' })
    const { s, m } = begin([pc, e], pc.id)
    const s2 = act(s, { type: 'boost', id: pc.id }, { map: m })
    expect(offers(s2, pc.id)).toContain('mastermind')
  })
  it('Mimic Mesh: el ataque contra el aliado queda pendiente; el protector se mueve 3 hacia él y después se resuelve', () => {
    const pr = mk({ cell: '2,5', systems: [{ key: 's1', id: 'ms_mimic_mesh', name: 'Mimic Mesh', kind: 'system', effect: '', tags: [], uses: null, maxUses: null, recharge: null, charged: true, destroyed: false }] as any })
    const al = mk({ cell: '8,5', stats: { hp: 30 } }), h2 = npc({ cell: '12,5', weapons: [weapon({ damage: [{ type: 'Kinetic', val: 1 }] })] })
    let { s, m } = begin([pr, al, h2], pr.id)
    s = act(s, { type: 'nominate', id: pr.id, key: 'mimic', target: al.id }, { map: m }); s = act(s, { type: 'end_turn' }, { map: m })
    s = act(s, { type: 'start_turn', id: h2.id, force: true }, { map: m })
    s = act(s, { type: 'attack', id: h2.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [al.id] }] }, { map: m, rng: fixed(0.5) })
    expect(s.pending[0]?.kind).toBe('interrupt')
    expect(() => act(s, { type: 'respond', pendingId: s.pending[0].id, choice: 'move', to: '2,6' }, { map: m })).toThrow()
    s = act(s, { type: 'respond', pendingId: s.pending[0].id, choice: 'move', to: '5,5' }, { map: m, rng: fixed(0.5) })
    expect(by(s, pr.id).cell).toBe('5,5')
    expect(s.log.some(e2 => /C\d+ → .* con Rifle/.test(e2.text) || /con Rifle/.test(e2.text))).toBe(true)
  })
  it('Blinkspace Jump: 3d6 de alcance y después la casilla; ocupada = se queda y pierde la acción', () => {
    const pc = mk({ cell: '2,5', ref: { frameId: 'mf_mourning_cloak' } }), e = npc({ cell: '6,5' })
    let { s, m } = begin([pc, e], pc.id)
    s = act(s, { type: 'blinkspace', id: pc.id }, { map: m, rng: (() => { const v = [0.1, 0.5, 0.9]; let i = 0; return () => v[i++ % 3] })() })
    expect(s.turn!.blink).toBe(1 + 4 + 6); expect(s.turn!.fullUsed).toBe(true)
    const s2 = act(s, { type: 'blinkspace', id: pc.id, to: '6,5' }, { map: m })
    expect(by(s2, pc.id).cell).toBe('2,5')
    const s3 = act(s, { type: 'blinkspace', id: pc.id, to: '12,5' }, { map: m })
    expect(by(s3, pc.id).cell).toBe('12,5')
  })
  it('Kraul Rifle: al impactar arponea; cuando el arponeado actúa en su turno se ofrece recoger', () => {
    const pc = mk({ cell: '2,5', weapons: [weapon({ id: 'mw_kraul_rifle', damage: [{ type: 'Kinetic', val: 1 }] })] }), e = npc({ cell: '8,5', stats: { hp: 30 } })
    let { s, m } = begin([pc, e], pc.id)
    s = act(s, { type: 'attack', id: pc.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [e.id] }] }, { map: m, rng: fixed(0.5) })
    expect(by(s, pc.id).marks?.kraul).toBe(e.id)
    s = act(s, { type: 'end_turn' }, { map: m }); s = act(s, { type: 'start_turn', id: e.id, force: true }, { map: m })
    s = act(s, { type: 'move', id: e.id, to: '9,5' }, { map: m })
    expect(offers(s, pc.id)).toContain('kraul')
  })
})

describe('Objetivo del sitrep: Victory Points y límite de rondas', async () => {
  const { newObjective, sitrepRoundLimit } = await import('../src/combat')
  it('límite de rondas sale del texto del sitrep', () => {
    expect(sitrepRoundLimit('● PC Victory: At the end of round 6 the PCs have a higher Victory Point total')).toBe(6)
    expect(sitrepRoundLimit('PC Victory: At the end of the sixth round, the PCs control the True CZ.')).toBe(6)
    expect(sitrepRoundLimit('The enemy Titan is destroyed.')).toBeNull()
  })
  it('Control: al final de la ronda puntúa quien está solo en cada CZ; al límite propone el resultado y el GM confirma', () => {
    const p = mk({ cell: '2,2' }), h = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '8,8' })
    const m: any = { ...map(), zones: [{ id: 'z1', type: 'cz', label: 'A', color: '#fff', gmOnly: false, cells: ['2,2', '2,3'] }, { id: 'z2', type: 'cz', label: 'B', color: '#fff', gmOnly: false, cells: ['8,8'] }, { id: 'z3', type: 'cz', label: 'C', color: '#fff', gmOnly: false, cells: ['12,12'] }] }
    let s = newCombatState({ name: 'T', combatants: [p, h] })
    s.objective = newObjective({ id: 'encombat_sitrep_05_control', name: 'Control', victory_conditions: 'At the end of round 1 …' })
    s = act(s, { type: 'start' }, { map: m })
    s = act(s, { type: 'start_turn', id: p.id }, { map: m }); s = act(s, { type: 'end_turn' }, { map: m })
    s = act(s, { type: 'start_turn', id: h.id }, { map: m }); s = act(s, { type: 'end_turn' }, { map: m })
    expect(s.objective!.vp).toEqual({ player: 1, hostile: 1 })
    expect(s.objective!.endPrompt?.proposal).toBe('defeat')     // empate → los PJ no tienen más puntos (p. 10)
    s = act(s, { type: 'objective_set', vp: { player: 3 } }, { map: m })
    expect(s.objective!.vp.player).toBe(3)
    s = act(s, { type: 'objective_resolve', result: 'victory' }, { map: m })
    expect(s.phase).toBe('ended'); expect(s.objective!.result).toBe('victory')
    expect(() => applyAction(s, { type: 'objective_resolve', result: 'victory' }, ctx({ viewer: { userId: 'u1', role: 'player' } }))).toThrow()
  })
  it('Reglas de puntaje editables: por mayoría y 1 por STRUCTURE, un NPC con 3 estructuras le gana a 2 mechas', () => {
    const p1 = mk({ cell: '2,2', structure: 1 } as any), p2 = mk({ cell: '2,3', structure: 1 } as any), h = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '3,2', structure: 3 } as any)
    const m: any = { ...map(), zones: [{ id: 'z1', type: 'cz', label: 'A', color: '#fff', gmOnly: false, cells: ['2,2', '2,3', '3,2'] }] }
    let s = newCombatState({ name: 'T', combatants: [p1, p2, h] })
    s.objective = newObjective({ id: 'encombat_sitrep_05_control', name: 'Control', victory_conditions: '' })
    s = act(s, { type: 'start' }, { map: m })
    s = act(s, { type: 'objective_set', rules: { contest: 'majority', weight: 'structure' } }, { map: m })
    for (const id of [p1.id, h.id, p2.id]) { s = act(s, { type: 'start_turn', id, force: true }, { map: m }); s = act(s, { type: 'end_turn' }, { map: m }) }
    expect(s.objective!.vp).toEqual({ player: 0, hostile: 1 })
    expect(() => act(s, { type: 'objective_set', rules: { weight: 'x' } }, { map: m })).toThrow()
  })
  it('King of the Hill (p. 17): PF/EF en vivo = presencia en la CZ, hostiles 1 por STRUCTURE, PJ y aliados 1; al final es una foto', () => {
    const p = mk({ cell: '2,2', structure: 4 } as any), ally = mk({ kind: 'npc', side: 'player', controller: null, cell: '2,3', structure: 2 } as any)
    const h = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '3,2', structure: 2 } as any), far = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '9,9' })
    const m: any = { ...map(), zones: [{ id: 'z1', type: 'cz', label: 'CZ', color: '#fff', gmOnly: false, cells: ['2,2', '2,3', '3,2'] }] }
    let s = newCombatState({ name: 'T', combatants: [p, ally, h, far] })
    s.objective = newObjective({ id: 'encombat_sitrep_12_king_of_the_hill', name: 'King Of The Hill', victory_conditions: 'At the end of round 1 …' })
    expect(s.objective!.scoring).toBe('presence'); expect(s.objective!.rules!.weight).toBe('structure')
    s = act(s, { type: 'start' }, { map: m })
    expect((viewCombat(s, gm) as any).score.now).toEqual({ player: 2, hostile: 2 })
    expect((viewCombat(s, gm) as any).objective.live).toBeUndefined()
    for (const id of [p.id, h.id, ally.id, far.id]) { s = act(s, { type: 'start_turn', id, force: true }, { map: m }); s = act(s, { type: 'end_turn' }, { map: m }) }
    expect(s.objective!.vp).toEqual({ player: 2, hostile: 2 })
    expect(s.objective!.endPrompt?.proposal).toBe('defeat')     // "equal or fewer Scoring PCs" → victoria enemiga
  })
})

describe('PINNING SPIRE (White Witch, decisión de mesa 16/12)', () => {
  const npc = (o: any = {}) => mk({ kind: 'npc', side: 'hostile', controller: null, ...o })
  const spire = { key: 's1', id: 'ms_pinning_spire', name: 'Pinning Spire', kind: 'system', effect: '', tags: [], uses: null, maxUses: null, recharge: null, charged: true, destroyed: false }
  const blade = weapon({ key: 'w1', name: 'Espada', wtype: 'Melee', range: [{ type: 'Threat', val: 1 }], damage: [{ type: 'Kinetic', val: 1 }] })
  const setup = (cell = '5,5') => {
    const ww = mk({ cell: '2,5', systems: [spire] as any, stats: { hp: 30 } }), e = npc({ cell, weapons: [blade] })
    const m = map()
    let s = active([ww, e], { map: m }); s = act(s, { type: 'start_turn', id: ww.id, force: true }, { map: m })
    return { s, m, ww, e }
  }
  it('activa a RANGE 3: los dos quedan IMMOBILIZED; fuera de alcance falla', () => {
    const { s, m, ww, e } = setup()
    expect(() => act(setup('9,5').s, { type: 'pinning_spire', id: setup('9,5').ww.id, target: e.id }, { map: m })).toThrow()
    const s2 = act(s, { type: 'pinning_spire', id: ww.id, target: e.id }, { map: m })
    expect(s2.pins).toHaveLength(1)
    expect(by(s2, ww.id).conditions.map(c => c.id)).toContain('immobilized'); expect(by(s2, e.id).conditions.map(c => c.id)).toContain('immobilized')
    expect(() => act(s, { type: 'activate', id: ww.id, system: 's1' }, { map: m })).toThrow()
  })
  it('el objetivo ataca en melee a la witch a distancia 3; al acertar termina el efecto', () => {
    const { s, m, ww, e } = setup()
    // sin el vínculo, el melee a distancia 3 no llega
    let s0 = act(s, { type: 'end_turn' }, { map: m }); s0 = act(s0, { type: 'start_turn', id: e.id, force: true }, { map: m })
    expect(() => act(s0, { type: 'attack', id: e.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [ww.id] }] }, { map: m, rng: fixed(0.5) })).toThrow(/THREAT/)
    let s2 = act(s, { type: 'pinning_spire', id: ww.id, target: e.id }, { map: m })
    s2 = act(s2, { type: 'end_turn' }, { map: m }); s2 = act(s2, { type: 'start_turn', id: e.id, force: true }, { map: m })
    // la línea de visión se sigue pidiendo (muro del test de p. 66; se corre al objetivo a 8,5 a mano)
    const far = JSON.parse(JSON.stringify(s2)); by(far, e.id).cell = '8,5'
    const wall = map({ '5,5': { marks: [], structure: 3 }, '5,4': { marks: [], structure: 3 }, '4,6': { marks: [], structure: 3 }, '5,6': { marks: [], structure: 3 }, '4,4': { marks: [], structure: 3 } })
    expect(() => act(far, { type: 'attack', id: e.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [ww.id] }] }, { map: wall, rng: fixed(0.5) })).toThrow(/visión/)
    const s3 = act(s2, { type: 'attack', id: e.id, mode: 'skirmish', attacks: [{ weapon: 'w1', targets: [ww.id] }] }, { map: m, rng: fixed(0.5) })
    expect(s3.pins).toHaveLength(0)
    expect(by(s3, e.id).conditions.map(c => c.id)).not.toContain('immobilized'); expect(by(s3, ww.id).conditions.map(c => c.id)).not.toContain('immobilized')
  })
  it('RAM a distancia cuenta como melee y también lo termina', () => {
    const { s, m, ww, e } = setup()
    let s2 = act(s, { type: 'pinning_spire', id: ww.id, target: e.id }, { map: m })
    s2 = act(s2, { type: 'end_turn' }, { map: m }); s2 = act(s2, { type: 'start_turn', id: e.id, force: true }, { map: m })
    by(s2, e.id).stats.attackBonus = 20; by(s2, e.id).stats.tierBonus = 20
    const s3 = act(s2, { type: 'ram', id: e.id, target: ww.id }, { map: m, rng: fixed(0.5) })
    expect(s3.pins).toHaveLength(0); expect(by(s3, ww.id).statuses).toContain('prone')
  })
  it('protocolo de la witch solo en un turno posterior; no se quita con STABILIZE ni se empuja', () => {
    const { s, m, ww, e } = setup()
    let s2 = act(s, { type: 'pinning_spire', id: ww.id, target: e.id }, { map: m })
    expect(() => act(s2, { type: 'pin_end', id: ww.id }, { map: m })).toThrow(/posterior/)
    expect(() => act(s2, { type: 'forced_move', id: e.id, to: '6,5' }, { map: m })).toThrow(/PINNING/)
    expect(() => act(s2, { type: 'stabilize', id: ww.id, primary: 'cool', secondary: 'condition', condition: 'immobilized', force: true }, { map: m })).toThrow(/PINNING/)
    s2 = act(s2, { type: 'end_turn' }, { map: m })
    s2 = act(s2, { type: 'start_turn', id: e.id, force: true }, { map: m }); s2 = act(s2, { type: 'end_turn' }, { map: m })
    s2 = act(s2, { type: 'start_turn', id: ww.id, force: true }, { map: m })
    const s3 = act(s2, { type: 'pin_end', id: ww.id }, { map: m })
    expect(s3.pins).toHaveLength(0); expect(by(s3, e.id).conditions.map(c => c.id)).not.toContain('immobilized')
  })
})

describe('FERROREACTIVE ARMOR (White Witch)', () => {
  it('+1 ARMOR después de cada daño hostil o propio (aunque se reduzca a 0), hasta +6; el de aliados no cuenta', () => {
    const ww = mk({ ref: { frameId: 'mf_white_witch' }, stats: { hp: 200, armor: 0 } }), al = mk(), e = mk({ kind: 'npc', side: 'hostile', controller: null })
    let s = active([ww, al, e])
    const hit = (from: string, amount: number) => { s = act(s, { type: 'apply_effects', id: from, source: 'test', effects: [{ kind: 'damage', target: 'target', targetId: ww.id, amount, damageType: 'Kinetic' }] }) }
    hit(e.id, 3)
    expect(by(s, ww.id).stats.armor).toBe(1); expect(by(s, ww.id).hp).toBe(197)   // el primer golpe no se reduce
    hit(e.id, 1)                                                                 // reducido a 0 por ARMOR 1: igual cuenta
    expect(by(s, ww.id).stats.armor).toBe(2); expect(by(s, ww.id).hp).toBe(197)
    hit(al.id, 5); expect(by(s, ww.id).stats.armor).toBe(2)
    hit(ww.id, 1); expect(by(s, ww.id).stats.armor).toBe(3)
    for (let i = 0; i < 6; i++) hit(e.id, 1)
    expect(by(s, ww.id).stats.armor).toBe(6); expect(by(s, ww.id).marks?.ferro).toBe(6)
  })
})

describe('BOOST después de BRACE (p. 73)', () => {
  it('sin movimiento estándar, pero el movimiento del BOOST se puede usar', () => {
    const a = mk({ cell: '2,5' }); const m = map()
    let s = active([a], { map: m }); s = act(s, { type: 'start_turn', id: a.id, force: true }, { map: m })
    s.turn!.braceRestricted = true; s.turn!.standardLeft = 0
    expect(() => act(s, { type: 'move', id: a.id, to: '3,5' }, { map: m })).toThrow(/BRACE/)
    const s2 = act(s, { type: 'boost', id: a.id, to: '4,5' }, { map: m })
    expect(by(s2, a.id).cell).toBe('4,5')
  })
})

describe('White Witch: ROOTED y HYPERACTIVE MODE', () => {
  const witch = (o: any = {}) => mk({ cell: '5,5', ref: { frameId: 'mf_white_witch' }, stats: { hp: 200, save: 11 }, ...o })
  it('ROOTED: protocolo que inmoviliza; resiste KINETIC y no queda PRONE', () => {
    const w = witch(), e = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '9,9' }); const m = map()
    let s = active([w, e], { map: m }); s = act(s, { type: 'start_turn', id: w.id, force: true }, { map: m })
    s = act(s, { type: 'rooted', id: w.id }, { map: m })
    expect(by(s, w.id).conditions.map(c => c.id)).toContain('immobilized')
    s = act(s, { type: 'apply_effects', id: e.id, source: 't', effects: [{ kind: 'damage', target: 'target', targetId: w.id, amount: 10, damageType: 'Kinetic' }] }, { map: m })
    expect(by(s, w.id).hp).toBe(195)
    s = act(s, { type: 'status', id: w.id, status: 'prone', on: true }, { map: m })
    expect(by(s, w.id).statuses).not.toContain('prone')
  })
  it('HYPERACTIVE: +2 y daño en BURST 1; al pasar de +12 explota en BURST 2 y vuelve a 0', () => {
    const w = witch(), near = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '6,5', stats: { hp: 100 } }), mid = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '7,5', stats: { hp: 100 } })
    const m = map()
    let s = active([w, near, mid], { map: m }); s = act(s, { type: 'start_turn', id: w.id, force: true }, { map: m })
    s = act(s, { type: 'core', id: w.id }, { map: m })
    expect(by(s, w.id).marks?.hyper).toBe(true); expect(s.turn!.quickUsed).toBe(0)
    const hit = () => { s = act(s, { type: 'apply_effects', id: near.id, source: 't', effects: [{ kind: 'damage', target: 'target', targetId: w.id, amount: 1, damageType: 'Energy' }] }, { map: m, rng: fixed(0.01) }) }
    hit()
    expect(by(s, w.id).stats.armor).toBe(2); expect(by(s, near.id).hp).toBe(99); expect(by(s, mid.id).hp).toBe(100)
    for (let i = 0; i < 5; i++) hit()
    expect(by(s, w.id).stats.armor).toBe(12)
    hit()
    expect(by(s, w.id).stats.armor).toBe(0); expect(by(s, w.id).marks?.ferro).toBe(0)
    expect(by(s, mid.id).hp).toBe(99)
    expect(by(s, mid.id).conditions.map(c => c.id)).toEqual(expect.arrayContaining(['immobilized', 'shredded'])); expect(by(s, mid.id).statuses).toContain('prone')
  })
})

describe('Desplegables con área (RAZOR SWARMS)', () => {
  it('despliega a rango SENSORS, libre, con BURST 1 que se va con el token', () => {
    const m = map()
    const hive = mk({ kind: 'npc', side: 'hostile', controller: null, cell: '2,2', systems: [{ key: 's0', id: 'npcf_razor_swarms_hive', name: 'RAZOR SWARMS', kind: 'system', effect: '', tags: [], uses: null, maxUses: null, recharge: 4, charged: true, destroyed: false }] as any })
    let s = active([hive, mk({ cell: '15,15' })], { map: m })
    s.turn = null; s.nextSide = 'hostile'
    s = act(s, { type: 'start_turn', id: hive.id, force: true }, { map: m })
    s = act(s, { type: 'deploy_item', id: hive.id, kind: 'drone', name: 'RAZOR SWARMS', size: 0.5, range: 10, cost: 'free', system: 's0', area: { pattern: 'Burst', val: 1 }, cell: '8,2' }, { map: m })
    const sw = s.combatants.find(c => c.name === 'RAZOR SWARMS')!
    const t = s.templates!.find(x => x.itemId === sw.id)!
    expect(t).toMatchObject({ pattern: 'Burst', val: 1, origin: '8,2' })
    expect(t.cells).toContain('8,2'); expect(t.cells.length).toBe(7)
    expect(sw.overlay).toBe(true)
    // no ocupa espacio: se puede desplegar otro encima de una unidad y las unidades entran en su casilla
    const other = s.combatants.find(c => c.kind === 'pc')!
    s = act(s, { type: 'deploy_item', id: hive.id, kind: 'drone', name: 'RAZOR SWARMS 2', size: 0.5, range: 30, cost: 'free', system: 's0', area: { pattern: 'Burst', val: 1 }, cell: other.cell }, { map: m })
    expect(s.combatants.find(c => c.name === 'RAZOR SWARMS 2')?.cell).toBe(other.cell)
    s = act(s, { type: 'place', id: other.id, cell: '8,2' }, { map: m })
    expect(by(s, other.id).cell).toBe('8,2')
    // reposicionarlo arrastra su área
    s = act(s, { type: 'place', id: sw.id, cell: '10,4' }, { map: m })
    expect(s.templates!.find(x => x.itemId === sw.id)).toMatchObject({ origin: '10,4' })
    expect(s.templates!.find(x => x.itemId === sw.id)!.cells).toContain('10,4')
    s = act(s, { type: 'template_clear' }, { map: m })
    expect(s.templates!.some(x => x.itemId === sw.id)).toBe(true)
    s = act(s, { type: 'remove', id: sw.id }, { map: m })
    expect(s.templates!.some(x => x.itemId === sw.id)).toBe(false)
  })
})

describe('El GM corrige estadísticas a mano (adjust con stats)', () => {
  it('cambia los números que usan las reglas y deja el valor anterior en el registro', () => {
    const t = mk({ stats: { armor: 0, evasion: 8 } })
    let s = active([t])
    s = act(s, { type: 'adjust', id: t.id, patch: { stats: { armor: 2, evasion: 12, hull: -1 } } })
    expect(by(s, t.id).stats).toMatchObject({ armor: 2, evasion: 12, hull: -1, speed: 4 })
    expect(s.log.at(-1)!.text).toContain('ARMOR 0 → 2, EVASION 8 → 12, HULL 0 → -1')
    s = act(s, { type: 'damage', id: t.id, parts: [{ type: 'Kinetic', amount: 5 }] })
    expect(by(s, t.id).hp).toBe(12)
  })
  it('bajar el máximo recorta el valor actual; subirlo no cura', () => {
    const t = mk()
    let s = active([t])
    s = act(s, { type: 'adjust', id: t.id, patch: { stats: { hp: 10, structure: 2 } } })
    expect(by(s, t.id)).toMatchObject({ hp: 10, structure: 2 })
    s = act(s, { type: 'adjust', id: t.id, patch: { stats: { hp: 20 } } })
    expect(by(s, t.id).hp).toBe(10)
  })
  it('SPEED en su turno ajusta el movimiento que le queda', () => {
    const t = mk()
    let s = act(active([t]), { type: 'start_turn', id: t.id })
    s = act(s, { type: 'adjust', id: t.id, patch: { stats: { speed: 6 } } })
    expect(s.turn!.standardLeft).toBe(6)
    s = act(s, { type: 'adjust', id: t.id, patch: { stats: { speed: 1 } } })
    expect(s.turn!.standardLeft).toBe(1)
  })
  it('SYSTEMS de un NPC cambia también su TECH ATTACK', () => {
    const t = mk({ kind: 'npc', side: 'hostile', controller: null })
    expect(by(act(active([t]), { type: 'adjust', id: t.id, patch: { stats: { sys: 3 } } }), t.id).stats.techAttack).toBe(3)
  })
  it('rechaza valores inválidos y a los jugadores', () => {
    const t = mk(), s = active([t]), p = (stats: any, c?: any) => () => act(s, { type: 'adjust', id: t.id, patch: { stats } }, c)
    expect(p({ size: 1.5 })).toThrow(/SIZE/)
    expect(p({ hp: 0 })).toThrow(/HP máx/)
    expect(p({ armor: null })).toThrow(/ARMOR/)
    expect(p({ toString: 1 })).toThrow(/no ajustable/)
    expect(p({ armor: 2 }, { viewer: { userId: 'u1', role: 'player' } })).toThrow(/no ajustable/)
  })
  it('SIZE que no entra en su lugar: lo cambia y avisa que hay que reubicarlo', () => {
    const t = mk({ cell: '5,5' }), o = mk({ cell: '6,5' }), c = { map: map() }
    const s = act(active([t, o], c), { type: 'adjust', id: t.id, patch: { stats: { size: 3 } } }, c)
    expect(by(s, t.id).stats.size).toBe(3)
    expect(s.log.at(-1)!.text).toContain('reubicarlo')
  })
  it('el GM quita y devuelve el CORE POWER', () => {
    const t = mk()
    let s = act(active([t]), { type: 'adjust', id: t.id, patch: { cp: false } })
    expect(by(s, t.id).cp).toBe(false)
    s = act(s, { type: 'adjust', id: t.id, patch: { cp: true } })
    expect(by(s, t.id).cp).toBe(true)
  })
})
