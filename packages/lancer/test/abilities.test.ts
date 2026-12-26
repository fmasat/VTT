/**
 * Auditoría de habilidades (frames de PJ, sistemas de PJ, clases y templates de NPC).
 * Un caso por habilidad con mecánica: se arma el combatiente desde los datos oficiales, se activa la habilidad en un
 * combate de prueba y se verifica el estado resultante (acción gastada, usos, recarga, calor, frecuencia, CORE POWER).
 * La referencia es el dato oficial (paquetes de Massif / LCP): `actions[].activation`, `frequency`, `core_system.*`
 * y los tags de acción de las features de NPC.
 */
import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { seededRng } from '@vtt/core'
import { describe, expect, it } from 'vitest'
import { LancerCatalog, PcCatalog, applyAction, buildNpcCombatants, buildPcCombatant, emptyPilot, loadDataset, newCombatState, normalizePilot, type Combatant, type CombatState, type MechData, type PilotData } from '../src'
import { costFromActivation, isTechCost, spendOf, type AbilityAction } from '../src/combat/abilities'
import { automationFor } from '../src/combat/automations'
import { DATA, unit } from './helpers'

const storage = createSqliteStorage(':memory:')
storage.content.upsertMany(loadDataset(DATA))
const pcat = new PcCatalog(storage.content)
const ncat = new LancerCatalog(storage.content)
const list = (kind: string) => storage.content.list('lancer', kind).map(r => r.data as any)

const gm = { userId: 'gm', role: 'gm' as const }
const ctx = () => ({ viewer: gm, rng: seededRng(7), map: null, now: '2026-12-16T00:00:00Z' })
const act = (s: CombatState, a: any) => applyAction(s, a, ctx()).state
const by = (s: CombatState, id: string) => s.combatants.find(c => c.id === id)!

const pilot = (mech: Partial<MechData>): PilotData => normalizePilot({
  ...emptyPilot(), name: 'Audit', callsign: 'Audit', licenseLevel: 12,
  mechSkills: { hull: 2, agi: 2, sys: 2, eng: 2 }, mechs: [{ id: 'm1', name: 'Test', frameId: 'mf_standard_pattern_i_everest', notes: '', weapons: [], systems: [], ...mech } as MechData]
})
/** Combate con el personaje en su turno (y un blanco del otro bando). */
function inTurn(c: Combatant): { s: CombatState; id: string } {
  const foe = buildNpcCombatants(unit('npcc_assault'), ncat, 4)[0]
  if (c.side === 'hostile') { foe.side = 'player'; foe.controller = null }
  c.revealed = true; c.deployed = true
  let s = newCombatState({ name: 'Auditoría', combatants: [c, foe] })
  s = act(s, { type: 'start' })
  s.turn = null; s.nextSide = c.side
  s = act(s, { type: 'start_turn', id: c.id, force: true })
  return { s, id: c.id }
}
const clone = (c: Combatant) => JSON.parse(JSON.stringify(c)) as Combatant
/** Verifica el gasto del turno según el costo del dato. */
function expectSpent(s: CombatState, c: Combatant, cost: string) {
  const t = s.turn!
  if (cost === 'quick') expect(t.quickUsed).toBe(1)
  if (cost === 'full') expect(t.fullUsed).toBe(true)
  if (cost === 'protocol' || cost === 'free') { expect(t.quickUsed).toBe(0); expect(t.fullUsed).toBe(false) }
  if (cost === 'reaction') expect(by(s, c.id).reactionsUsed.length + (by(s, c.id).lastReactionTurn !== null ? 1 : 0)).toBeGreaterThan(0)
  if (cost === 'none') { expect(t.quickUsed).toBe(0); expect(t.fullUsed).toBe(false) }
}

// ============================================================ frames de PJ
const frames = list('frame')
describe(`Frames de PJ (${frames.length}): rasgos, core system y core power`, () => {
  it('están todos los frames de los paquetes cargados (Core 29, Long Rim 6, Wallflower 5, KTB 4, Solstice Rain 1, variantes EC 4)', () => {
    expect(frames.length).toBe(49)
  })
  for (const f of frames) {
    describe(f.name, () => {
      const c = buildPcCombatant('p1', pilot({ frameId: f.id }), pcat, 'u1')
      it('tiene cada rasgo, el core (activo y pasivo) y las armas integradas del dato', () => {
        for (const t of f.traits ?? []) expect(c.systems.some(s => s.kind === 'trait' && s.name === t.name), `rasgo ${t.name}`).toBe(true)
        const core = c.systems.find(s => s.kind === 'core')!
        expect(core, 'core').toBeTruthy()
        expect(core.actions![0].cost).toBe(costFromActivation(f.core_system.activation))
        if (f.core_system.passive_name || f.core_system.passive_effect) expect(c.systems.some(s => s.key === 'core:passive'), 'core pasivo').toBe(true)
        if (f.core_system.use) for (const a of f.core_system.active_actions ?? []) expect(core.actions!.some(x => x.name === a.name && x.coreActive), `acción con core activo ${a.name}`).toBe(true)
        for (const id of f.core_system.integrated ?? []) if (pcat.weapon(id)) expect(c.weapons.some(w => w.id === id), `arma integrada ${id}`).toBe(true)
      })
      it(`CORE POWER: ${f.core_system.activation}, un solo uso hasta FULL REPAIR`, () => {
        const { s: s0, id } = inTurn(clone(c))
        let s = act(s0, { type: 'core', id })
        expect(by(s, id).cp).toBe(false)
        expectSpent(s, c, spendOf(costFromActivation(f.core_system.activation) ?? 'quick'))
        const use = String(f.core_system.use ?? '').toLowerCase()
        if (use === 'encounter') expect(by(s, id).coreActive).toEqual({ until: 'scene' })
        else if (use === 'next turn') expect(by(s, id).coreActive?.until).toBe(by(s, id).turnCount + 1)
        else expect(by(s, id).coreActive ?? null).toBeNull()
        expect(() => act(s, { type: 'core', id })).toThrow(/CORE POWER/)
      })
      const core = c.systems.find(s => s.kind === 'core')!
      core.actions!.forEach((a, i) => {
        if (!a.coreActive) return
        it(`acción con core activo: ${a.name} (${a.cost})`, () => {
          const { s: s0, id } = inTurn(clone(c))
          expect(() => act(s0, { type: 'activate', id, system: 'core', action: i })).toThrow(/CORE POWER activo/)
          const coreCost = spendOf(core.actions![0].cost)
          let s = act(s0, { type: 'core', id })
          if (coreCost !== 'protocol' && coreCost !== 'free' && spendOf(a.cost) !== 'protocol') { s.turn!.quickUsed = 0; s.turn!.fullUsed = false; s.turn!.actions = [] }
          if (spendOf(a.cost) === 'protocol') { s.turn!.quickUsed = 0; s.turn!.fullUsed = false; s.turn!.moved = false }
          if (isTechCost(a.cost)) return
          s = act(s, { type: 'activate', id, system: 'core', action: i })
          if (a.deactivate) expect(by(s, id).coreActive ?? null).toBeNull()
        })
      })
      for (const sys of c.systems.filter(s => s.kind === 'trait')) {
        sys.actions?.forEach((a, i) => {
          if (a.cost === 'none' || isTechCost(a.cost) || automationFor(sys.id)) return
          it(`${sys.name}${a.name !== sys.name ? ': ' + a.name : ''} — ${a.cost}${a.freq ? `, ${a.freq.n}/${a.freq.per}` : ''}`, () => {
            const { s: s0, id } = inTurn(clone(c))
            let s = act(s0, { type: 'activate', id, system: sys.key, action: i })
            expectSpent(s, c, spendOf(a.cost))
            if (a.freq?.per === 'round' && a.freq.n === 1) expect(() => act(s, { type: 'activate', id, system: sys.key, action: i })).toThrow(/1\/round/)
          })
        })
      }
    })
  }
})

// ============================================================ sistemas de PJ
const systems = list('mech_system')
describe(`Sistemas de PJ (${systems.length}): costo, frecuencia, calor propio y usos`, () => {
  for (const sd of systems) {
    const c = buildPcCombatant('p1', pilot({ systems: [sd.id] }), pcat, 'u1')
    const s = c.systems.find(x => x.id === sd.id)
    if (!s) { it.skip(`${sd.name}: no se arma en combate`, () => {}); continue }
    s.actions!.forEach((a, i) => {
      if (a.cost === 'none' || sd.id === 'ms_pinning_spire') return
      it(`${sd.name}${a.name !== sd.name ? ': ' + a.name : ''} — ${a.cost}${a.freq ? `, ${a.freq.n}/${a.freq.per}` : ''}${s.heatSelf ? `, HEAT ${s.heatSelf}` : ''}`, () => {
        const { s: s0, id } = inTurn(clone(c))
        if (isTechCost(a.cost)) {
          // se usa desde Tech: QUICK TECH / FULL TECH, con el sistema y la acción elegida
          expect(() => act(s0, { type: 'activate', id, system: s.key, action: i })).toThrow(/Tech/)
          const st = act(s0, { type: 'tech', id, mode: a.cost === 'full_tech' ? 'full' : 'quick', options: [{ option: 'system', system: s.key, action: i }] })
          expectSpent(st, c, spendOf(a.cost))
          if (s.heatSelf) expect(by(st, id).heat).toBe(s.heatSelf)
          return
        }
        let st = act(s0, { type: 'activate', id, system: s.key, action: i })
        expectSpent(st, c, spendOf(a.cost))
        const secondary = /^deactivate/i.test(a.name)
        if (s.heatSelf && !secondary) expect(by(st, id).heat).toBe(s.heatSelf)
        if (s.maxUses !== null && !secondary) expect(by(st, id).systems.find(x => x.key === s.key)!.uses).toBe(s.maxUses - 1)
        if (a.freq?.per === 'round' && a.freq.n === 1) expect(() => act(st, { type: 'activate', id, system: s.key, action: i })).toThrow(/1\/round/)
      })
    })
  }
})

// ============================================================ NPC: clases y templates
const classes = list('npc_class')
const templates = list('npc_template')
function featureCases(label: string, mk: () => Combatant, ids: string[]) {
  for (const fid of ids) {
    const f = ncat.getFeature(fid)
    it(`${label} · ${f?.name ?? fid}: existe en los datos`, () => expect(f, fid).toBeTruthy())
    if (!f) continue
    const c0 = mk()
    if (f.type === 'Weapon') {
      const w = c0.weapons.find(x => x.id === fid)
      it(`${label} · ${f.name}: arma en combate (${f.weapon_type ?? '?'})`, () => {
        expect(w, 'arma').toBeTruthy()
        expect(w!.damage.length + (/no damage|doesn't deal|deals no/i.test(String(f.effect ?? '') + String(f.on_hit ?? '')) ? 1 : 0)).toBeGreaterThanOrEqual((f.damage ?? []).length ? 1 : 0)
        const { s: s0, id } = inTurn(clone(c0))
        const foe = s0.combatants.find(x => x.id !== id)!
        const full = w!.size === 'Superheavy'
        const st = act(s0, { type: 'attack', id, mode: full ? 'barrage' : 'skirmish', attacks: [{ weapon: w!.key, targets: [foe.id] }], force: true })
        expect(st.log.some(e => e.kind === 'attack' || /ataque|attack/i.test(e.text))).toBe(true)
      })
      continue
    }
    const sys = c0.systems.find(x => x.id === fid)
    it(`${label} · ${f.name}: en combate con su acción del LCP`, () => {
      expect(sys, 'feature en combate').toBeTruthy()
      const tags = (f.tags ?? []).map((t: any) => t.id)
      const acts = sys!.actions!
      if (f.type === 'Reaction') expect(acts.some(a => a.cost === 'reaction')).toBe(true)
      if (f.type === 'Tech') expect(acts.every(a => isTechCost(a.cost))).toBe(true)
      for (const [tag, cost] of [['tg_quick_action', 'quick'], ['tg_full_action', 'full'], ['tg_protocol', 'protocol'], ['tg_free_action', 'free']] as const) if (tags.includes(tag) && f.type !== 'Tech') expect(acts.some(a => a.cost === cost), `${tag}`).toBe(true)
      if (tags.includes('tg_round')) expect(acts.every(a => a.freq?.n === 1 && a.freq.per === 'round')).toBe(true)
    })
    sys?.actions?.forEach((a: AbilityAction, i: number) => {
      if (a.cost === 'none' || automationFor(fid)) return
      it(`${label} · ${f.name} — ${a.cost}${sys.recharge ? `, Recharge ${sys.recharge}+` : ''}${sys.maxUses !== null ? `, Limited ${sys.maxUses}` : ''}`, () => {
        const { s: s0, id } = inTurn(clone(c0))
        if (isTechCost(a.cost)) {
          const foe = s0.combatants.find(x => x.id !== id)!
          const st = act(s0, { type: 'tech', id, mode: a.cost === 'full_tech' ? 'full' : 'quick', options: [{ option: 'system', system: sys.key, target: foe.id }] })
          expectSpent(st, c0, spendOf(a.cost))
          if (sys.recharge) expect(by(st, id).systems.find(x => x.key === sys.key)!.charged).toBe(false)
          return
        }
        const st = act(s0, { type: 'activate', id, system: sys.key, action: i, force: a.cost === 'reaction' })
        expectSpent(st, c0, spendOf(a.cost))
        const after = by(st, id).systems.find(x => x.key === sys.key)!
        if (sys.recharge) expect(after.charged).toBe(false)
        if (sys.maxUses !== null) expect(after.uses).toBe(sys.maxUses - 1)
        if (a.freq?.per === 'round' && a.cost !== 'reaction' && !sys.recharge && sys.maxUses === null) expect(() => act(st, { type: 'activate', id, system: sys.key, action: i })).toThrow(/1\/round/)
      })
    })
  }
}

describe(`Clases de NPC (${classes.length}): features base y opcionales`, () => {
  it('están las 61 clases cargadas (Core 33, especiales 7, EC 10, IngFlame 4, Wallflower 4, OWS 1, Siren\'s Song 2)', () => expect(classes.length).toBe(61))
  for (const cls of classes) {
    describe(cls.name, () => {
      const mk = () => buildNpcCombatants(unit(cls.id, { optionalFeatureIds: [...(cls.optional_features ?? [])] }), ncat, 4)[0]
      featureCases(cls.name, mk, [...(cls.base_features ?? []), ...(cls.optional_features ?? [])])
    })
  }
})

describe(`Templates de NPC (${templates.length}): features y apilado`, () => {
  it('están los 18 templates cargados (Core 12, Dustgrave 3, OWS 1, homebrew 2)', () => expect(templates.length).toBe(18))
  for (const tp of templates) {
    describe(tp.name, () => {
      const base = tp.id === 'npct_squad' ? 'npcc_squad' : 'npcc_assault'
      const mk = () => buildNpcCombatants(unit(base, { templateIds: [tp.id], optionalFeatureIds: [...(tp.optional_features ?? [])] }), ncat, 4)[0]
      featureCases(tp.name, mk, [...(tp.base_features ?? []), ...(tp.optional_features ?? [])])
    })
  }
})

// ============================================================ correcciones puntuales de la auditoría
describe('Correcciones de la auditoría', () => {
  const pc = (m: Partial<MechData>) => buildPcCombatant('p1', pilot(m), pcat, 'u1')
  const npc = (classId: string, o: any = {}) => buildNpcCombatants(unit(classId, o), ncat, 4)[0]
  it('CORE POWER del Everest (HYPERSPEC FUEL INJECTOR) es un protocolo y queda activo la escena; da BOOST libre mientras dura', () => {
    const { s: s0, id } = inTurn(pc({ frameId: 'mf_standard_pattern_i_everest' }))
    let s = act(s0, { type: 'core', id })
    expect(s.turn!.quickUsed).toBe(0); expect(s.turn!.fullUsed).toBe(false)
    expect(by(s, id).coreActive).toEqual({ until: 'scene' })
    const core = by(s, id).systems.find(x => x.kind === 'core')!
    const i = core.actions!.findIndex(a => /Boost/.test(a.name))
    expect(core.actions![i].cost).toBe('free')
    s = act(s, { type: 'activate', id, system: 'core', action: i })
    expect(s.turn!.quickUsed).toBe(0)
  })
  it('CORE POWER del Black Witch (MAG FIELD) es acción completa y dura hasta el fin del próximo turno', () => {
    const { s: s0, id } = inTurn(pc({ frameId: 'mf_black_witch' }))
    const s = act(s0, { type: 'core', id })
    expect(s.turn!.fullUsed).toBe(true)
    expect(by(s, id).coreActive?.until).toBe(by(s, id).turnCount + 1)
    const s2 = act(s, { type: 'end_turn' })
    expect(by(s2, id).coreActive ?? null).not.toBeNull()
  })
  it('White Witch: FERROREACTIVE ARMOR (core pasivo) aparece como rasgo además del HYPERACTIVE MODE', () => {
    const c = pc({ frameId: 'mf_white_witch' })
    expect(c.systems.find(x => x.key === 'core:passive')!.name).toBe('Ferroreactive Armor')
    expect(c.systems.find(x => x.kind === 'core')!.actions![0].cost).toBe('protocol')
  })
  it('Sistema con calor propio (TYPE-3 PROJECTED SHIELD): protocolo y suma su HEAT self al activarlo', () => {
    const c = pc({ systems: ['ms_type_3_projected_shield'] })
    const s = c.systems.find(x => x.id === 'ms_type_3_projected_shield')!
    expect(s.actions![0].cost).toBe('protocol')
    const { s: s0, id } = inTurn(c)
    const st = act(s0, { type: 'activate', id, system: s.key, action: 0 })
    expect(st.turn!.quickUsed).toBe(0)
    expect(by(st, id).heat).toBe(s.heatSelf)
  })
  it('INVADE de un sistema de PJ (NEUROSPIKE: Shrike Code): ataque de tech desde Tech y 2 de calor al impactar (p. 70)', () => {
    const c = pc({ systems: ['ms_neurospike'] })
    const s = c.systems.find(x => x.id === 'ms_neurospike')!
    expect(s.actions!.map(a => a.cost)).toEqual(['invade', 'invade'])
    const { s: s0, id } = inTurn(c)
    const foe = s0.combatants.find(x => x.id !== id)!
    foe.stats.edef = 0
    const st = act(s0, { type: 'tech', id, mode: 'quick', options: [{ option: 'system', system: s.key, action: 0, target: foe.id }] })
    expect(st.turn!.quickUsed).toBe(1)
    expect(by(st, foe.id).heat).toBeGreaterThanOrEqual(2)
  })
  it('FULL TECH de un sistema no entra en un QUICK TECH', () => {
    const c = pc({ systems: ['ms_law_of_blades'] })
    const s = c.systems.find(x => x.id === 'ms_law_of_blades')!
    const { s: s0, id } = inTurn(c)
    expect(() => act(s0, { type: 'tech', id, mode: 'quick', options: [{ option: 'system', system: s.key, action: 0 }] })).toThrow(/FULL TECH/)
    const st = act(s0, { type: 'tech', id, mode: 'full', options: [{ option: 'system', system: s.key, action: 0 }] })
    expect(st.turn!.fullUsed).toBe(true)
  })
  it('Rasgo con 1/round del dato (Sunzi SLIP) se controla', () => {
    const c = pc({ frameId: 'mf_sunzi' })
    expect(c.systems.find(x => x.name === 'Slip')!.actions![0].freq).toEqual({ n: 1, per: 'round' })
  })
  it('SEEDER: con TRIPWIRES, LAY MINES gana RECHARGE 5+; sin TRIPWIRES no', () => {
    const sin = npc('npcc_seeder').systems.find(x => x.id === 'npcf_lay_mines_seeder')!
    expect(sin.recharge).toBeNull()
    const con = npc('npcc_seeder', { optionalFeatureIds: ['npcf_tripwires_seeder'] }).systems.find(x => x.id === 'npcf_lay_mines_seeder')!
    expect(con.recharge).toBe(5)
    expect(con.actions![0].freq).toEqual({ n: 1, per: 'turn' })
  })
  it('Resistencias e inmunidades del texto: BARRICADE resiste kinetic, PYRO inmune a Burn, ULTRA (SUPERIOR REACTOR) inmune a STUNNED y EXPOSED', () => {
    expect(npc('npcc_barricade', { optionalFeatureIds: ['npcf_shock_plating_barricade'] }).resist).toContain('Kinetic')
    expect(npc('npcc_pyro', { optionalFeatureIds: ['npcf_insulated_pyro'] }).immune).toContain('Burn')
    const u = npc('npcc_assault', { templateIds: ['npct_ultra'], optionalFeatureIds: ['npcf_superior_reactor_ultra'] })
    expect(u.immune).toEqual(expect.arrayContaining(['Stunned', 'Exposed']))
    let s = newCombatState({ name: 'x', combatants: [u] }); s = act(s, { type: 'start' })
    s = act(s, { type: 'condition', id: u.id, condition: 'stunned', on: true })
    expect(by(s, u.id).conditions.some(c => c.id === 'stunned')).toBe(false)
  })
  it('GRUNT (CHAFF): al superar una salvación no recibe daño, ni siquiera la mitad', () => {
    const g = npc('npcc_assault', { templateIds: ['npct_grunt'] })
    const a = npc('npcc_assault'); a.side = 'player'
    g.stats.agi = 30
    let s = newCombatState({ name: 'x', combatants: [g, a] }); s = act(s, { type: 'start' })
    s = act(s, { type: 'apply_effects', id: a.id, source: 'prueba', effects: [{ kind: 'save', targetId: g.id, saveTarget: 10, save: { skill: 'agi', halfOnSuccess: true, effects: [{ kind: 'damage', amount: 6, damageType: 'Explosive' }] } }] })
    expect(by(s, g.id).hp).toBe(1)
  })
  it('Templates se apilan según el texto: ELITE +1 STRUCTURE/+1 STRESS y 2 turnos; ULTRA +3/+3, +5 HP y 2 turnos; GRUNT 1 HP', () => {
    const base = npc('npcc_assault'), el = npc('npcc_assault', { templateIds: ['npct_elite'] }), ul = npc('npcc_assault', { templateIds: ['npct_ultra'] }), gr = npc('npcc_assault', { templateIds: ['npct_grunt'] })
    expect(el.stats.structure).toBe(base.stats.structure + 1); expect(el.stats.stress).toBe(base.stats.stress + 1); expect(el.activations).toBe(2)
    expect(ul.stats.structure).toBe(base.stats.structure + 3); expect(ul.stats.hp).toBe(base.stats.hp + 5); expect(ul.activations).toBe(2)
    expect(gr.stats.hp).toBe(1)
    const both = npc('npcc_assault', { templateIds: ['npct_veteran', 'npct_commander'] })
    expect(both.stats.structure).toBe(base.stats.structure + 2)
  })
  it('Frame variante (EFFICIENT): recupera 1 CP al final de la escena en que usó el core; sin usarlo no', () => {
    const { s: s0, id } = inTurn(pc({ frameId: 'encombat_variantframe_ips_n_bligh' }))
    let s = act(s0, { type: 'core', id })
    expect(by(s, id).cp).toBe(false)
    s = act(s, { type: 'end' })
    expect(by(s, id).cp).toBe(true)
  })
  it('LANCASTER (INSULATED): inmune a Burn en combate', () => {
    expect(pc({ frameId: 'mf_lancaster' }).immune).toContain('Burn')
  })
  it('VETERAN (LEGENDARY): la tabla de STRUCTURE se tira dos veces', () => {
    const v = npc('npcc_assault', { templateIds: ['npct_veteran'], optionalFeatureIds: ['npcf_legendary_veteran'] })
    let s = newCombatState({ name: 'x', combatants: [v] }); s = act(s, { type: 'start' })
    s = act(s, { type: 'damage', id: v.id, parts: [{ type: 'Kinetic', amount: v.stats.hp + 1, ap: true }] })
    expect(s.log.some(e => /LEGENDARY/.test(e.text))).toBe(true)
  })
  it('[U] RAPID RESPONSE (Sentinel) y HEADSHOT (Veteran) son 1/round, como dice el Core Rulebook', () => {
    const se = npc('npcc_sentinel', { optionalFeatureIds: ['npcf_rapid_response_sentinel'] }).systems.find(x => x.id === 'npcf_rapid_response_sentinel')!
    expect(se.actions!.every(a => a.freq?.n === 1 && a.freq.per === 'round')).toBe(true)
    const ve = npc('npcc_assault', { templateIds: ['npct_veteran'], optionalFeatureIds: ['npcf_headshot_veteran'] }).systems.find(x => x.id === 'npcf_headshot_veteran')!
    expect(ve.actions![0].freq).toEqual({ n: 1, per: 'round' })
  })
})

// ============================================================ templates homebrew de Franco (data/lancer/homebrew)
describe('Templates homebrew', () => {
  const npc = (o: any = {}) => buildNpcCombatants(unit('npcc_assault', o), ncat, 4)[0]
  it('EXOESQUELETO: -2 HP y +2 Evasion; el Size lo elige el GM con la feature opcional', () => {
    const base = npc(), exo = npc({ templateIds: ['homebrew_npct_exoesqueleto'] })
    expect(exo.stats.hp).toBe(base.stats.hp - 2)
    expect(exo.stats.evasion).toBe(base.stats.evasion + 2)
    expect(npc({ templateIds: ['homebrew_npct_exoesqueleto'], optionalFeatureIds: ['homebrew_exoesqueleto_size_half'] }).stats.size).toBe(0.5)
    expect(npc({ templateIds: ['homebrew_npct_exoesqueleto'], optionalFeatureIds: ['homebrew_exoesqueleto_size_1'] }).stats.size).toBe(1)
  })
  it('LINKED: power -100, marcado como homebrew y sin cambios de stats (reglas solo como texto)', () => {
    const tp = templates.find(t => t.id === 'homebrew_npct_linked')!
    expect(tp.power).toBe(-100); expect(tp._homebrew).toBe(true)
    const base = npc(), l = npc({ templateIds: ['homebrew_npct_linked'] })
    expect(l.stats).toEqual(base.stats)
    expect(l.systems.filter(x => x.id.startsWith('homebrew_linked_')).length).toBe(4)
  })
})

// ============================================================ protocolos olvidados (decisión del proyecto, no regla oficial)
describe('Protocolos retroactivos (GM)', () => {
  const setup = () => {
    const c = buildPcCombatant('p1', pilot({ systems: ['ms_type_3_projected_shield'] }), pcat, 'u1')
    const { s, id } = inTurn(c)
    return { s, id, shield: { type: 'activate', id, system: c.systems.find(x => x.id === 'ms_type_3_projected_shield')!.key, action: 0 } }
  }
  const asPlayer = (s: CombatState, a: any) => applyAction(s, a, { ...ctx(), viewer: { userId: 'u1', role: 'player' as const } }).state
  it('después de actuar: el GM puede con `retro`, sin gastar acciones; el jugador no, aunque lo mande', () => {
    const { s: s0, id, shield } = setup()
    const s = act(s0, { type: 'boost', id })
    expect(() => act(s, shield)).toThrow(/inicio del turno/)
    expect(() => asPlayer(s, { ...shield, retro: true })).toThrow(/inicio del turno/)
    const s2 = act(s, { ...shield, retro: true })
    expect(s2.turn!.quickUsed).toBe(1)
    expect(by(s2, id).heat).toBeGreaterThan(by(s, id).heat)
    expect(s2.log.some(e => e.kind === 'gm' && /retroactivo/.test(e.text))).toBe(true)
  })
  it('con el turno terminado vale para su último turno; el jugador no puede', () => {
    const { s: s0, id } = setup()
    const s = act(s0, { type: 'end_turn' })
    expect(() => asPlayer(s, { type: 'core', id, retro: true })).toThrow(/No es el turno/)
    const s2 = act(s, { type: 'core', id, retro: true })
    expect(by(s2, id).coreActive).toEqual({ until: 'scene' })
    expect(by(s2, id).cp).toBe(false)
  })
  it('cada protocolo, una vez por turno: no se repite si ya lo usó', () => {
    const { s: s0, id, shield } = setup()
    let s = act(s0, shield)
    s = act(s, { type: 'boost', id })
    expect(() => act(s, { ...shield, retro: true })).toThrow(/ya usó/)
    expect(() => act(act(s, { type: 'end_turn' }), { ...shield, retro: true })).toThrow(/ya usó/)
  })
  it('no sirve para otras acciones ni antes del primer turno', () => {
    const { s: s0, id } = setup()
    const s = act(s0, { type: 'end_turn' })
    expect(() => act(s, { type: 'boost', id, retro: true })).toThrow(/No es el turno/)
    const fresh = structuredClone(s0); fresh.turn = null; by(fresh, id).turnCount = 0
    expect(() => act(fresh, { type: 'core', id, retro: true })).toThrow(/todavía no tuvo un turno/)
  })
})
