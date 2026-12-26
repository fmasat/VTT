/**
 * Armado de combatientes a partir de lo que ya existe en la campaña:
 * - PJ: piloto + mecha activo, con los stats derivados del Character Manager (Fase 2).
 * - NPC: unidad del encuentro (Fase 1): clase al tier elegido + templates + opcionales.
 */
import { randomUUID } from 'node:crypto'
import type { LancerCatalog } from '../catalog'
import { deriveUnit } from '../difficulty'
import type { PcCatalog } from '../pc/catalog'
import { deriveMech, grit } from '../pc/rules'
import type { PilotData } from '../pc/types'
import { prototypeRange, weaponConfigSpec } from '../pc/weapon-config'
import type { UnitInstance } from '../types'
import { tierValue } from './dice'
import type { Combatant, CombatStats, SystemState, Tag, WeaponState } from './types'
import { coreActions, coreDuration, corePassiveActions, heatSelfOf, npcFeatureActions, pcSystemActions, traitActions } from './abilities'

const tagsOf = (item: any): Tag[] => [...(item?.tags ?? []), ...(item?.profiles?.[0]?.tags ?? [])].map((t: any) => ({ id: String(t.id), ...(t.val !== undefined ? { val: t.val } : {}) }))
/** Sistema de Dustgrave (p. 72) que se usa una vez por FULL REPAIR; lo resuelve System Trauma (rules/damage.ts). */
export const ARMAMENT_REDUNDANCY = 'ms_armament_redundancy'
export const tagOf = (tags: Tag[], id: string) => tags.find(t => t.id === id)
/** 'kinetic' -> 'Kinetic': parte de los datos de NPC viene en minúsculas y las reglas comparan por tipo. */
export const normType = (t: any) => { const v = String(t ?? 'Kinetic').trim(); return v ? v[0].toUpperCase() + v.slice(1).toLowerCase() : 'Kinetic' }
/** Texto de un campo que en algunos datos viene como objeto (p. ej. on_hit: { detail, add_status }). */
const txt = (v: any): string => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'object' ? String(v.detail ?? v.description ?? v.effect ?? '') : String(v))
const num = (v: any, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d }

function base(partial: Partial<Combatant> & Pick<Combatant, 'kind' | 'side' | 'name' | 'stats'>): Combatant {
  const s = partial.stats
  return {
    id: randomUUID(), controller: null, label: '', ref: {}, tags: [],
    hp: s.hp, heat: 0, structure: s.structure, stress: s.stress, repairs: s.repcap, burn: 0, overshield: 0,
    cp: partial.kind === 'pc', overchargeCount: 0, statuses: [], conditions: [], resist: [], immune: [], weapons: [], systems: [],
    cell: null, deployed: true, revealed: true, scanned: false, activations: 1, turnsThisRound: 0, turnCount: 0,
    reactionsUsed: [], lastReactionTurn: null, braceUntilTurn: null, bolsterUntilTurn: null, meltdownAtTurn: null,
    pendingChoices: [], dangerousCheckedRound: null, notes: '',
    ...partial
  }
}

/** Mecha activo del piloto como combatiente. `controller` = usuario dueño del piloto. */
export function buildPcCombatant(pilotId: string, p: PilotData, cat: PcCatalog, controller: string | null): Combatant {
  const mech = p.mechs.find(m => m.id === p.activeMechId) ?? p.mechs[0]
  if (!mech) throw Object.assign(new Error(`${p.callsign || p.name}: el piloto no tiene mecha`), { statusCode: 400 })
  const d = deriveMech(p, mech, cat)
  if (!d.stats) throw Object.assign(new Error(`${p.callsign || p.name}: el mecha no tiene un frame válido`), { statusCode: 400 })
  const st = d.stats, ms = p.mechSkills
  const stats: CombatStats = {
    hp: st.hp, armor: st.armor, evasion: st.evasion, edef: st.edef, speed: st.speed, sensors: st.sensor_range, save: st.save,
    heatcap: st.heatcap, size: st.size, structure: st.structure, stress: st.stress, repcap: st.repcap,
    techAttack: st.tech_attack, attackBonus: st.attack_bonus, hull: ms.hull, agi: ms.agi, sys: ms.sys, eng: ms.eng, tierBonus: grit(p.licenseLevel)
  }
  const weapons: WeaponState[] = []
  for (const m of d.mounts) {
    const refs = m.type === 'Integrated' ? (m.integratedId ? [{ id: m.integratedId, slot: 0, damageType: undefined as string | undefined }] : []) : m.weapons
    for (const w of refs) {
      const wd = cat.weapon(w.id); if (!wd) continue
      let tags = tagsOf(wd); const lim = tagOf(tags, 'tg_limited')
      const dmg = (wd.damage ?? wd.profiles?.[0]?.damage ?? []).map((x: any) => ({ type: normType(x.type === 'Variable' && w.damageType ? w.damageType : x.type), val: x.val }))
      // armas configurables (Prototype Weapon): tipo, alcance, usos tirados y mejoras elegidas en el Character Manager
      const spec = weaponConfigSpec(wd), cfg = (w as any).config ?? {}
      const tw: string[] = spec?.tweaks ? cfg.tweaks ?? [] : []
      if (tw.includes('computer') && !tagOf(tags, 'tg_smart')) tags = [...tags, { id: 'tg_smart' }]
      // mods de arma: tags que suman (p. ej. NANOCOMPOSITE ADAPTATION, p. 194: "it gains SMART and SEEKING")
      const md: any = (w as any).modId ? cat.mod((w as any).modId) : null
      for (const t of tagsOf({ tags: md?.added_tags })) if (!tagOf(tags, t.id)) tags = [...tags, t]
      const maxUses = lim ? (spec?.dice ? num(cfg.maxUses) : num(lim.val)) + st.limited_bonus : null
      const wtype = spec?.weaponTypes && cfg.weaponType ? cfg.weaponType : wd.type
      weapons.push({
        key: `${m.key}:${w.slot}`, id: wd.id, name: wd.name, size: wd.mount, wtype, mount: m.key, tags,
        range: spec?.weaponTypes && cfg.weaponType ? prototypeRange(cfg.weaponType) : wd.range ?? wd.profiles?.[0]?.range ?? [], damage: dmg, attackBonus: null, accuracy: (m.accuracy ?? 0) + (tw.includes('optics') ? 1 : 0),
        loaded: true, uses: maxUses, maxUses, recharge: null, charged: true, destroyed: false,
        effect: txt(wd.effect ?? wd.profiles?.[0]?.effect), onHit: txt(wd.on_hit ?? wd.profiles?.[0]?.on_hit),
        integrated: m.type === 'Integrated'
      })
    }
  }
  const systems: SystemState[] = []
  const sysIds = [...mech.systems.map(id => ({ id, integrated: false })), ...d.integratedSystems.map((x: any) => ({ id: x.id, integrated: true }))]
  sysIds.forEach((s, i) => {
    const sd = cat.system(s.id); if (!sd) return
    const tags = tagsOf(sd), lim = tagOf(tags, 'tg_limited'), maxUses = lim ? num(lim.val) + st.limited_bonus : sd.id === ARMAMENT_REDUNDANCY ? 1 : null
    const heat = heatSelfOf(tags)
    systems.push({ key: `s${i}`, id: sd.id, name: sd.name, kind: 'system', effect: [sd.effect, ...(sd.actions ?? []).map((x: any) => `${x.name ? x.name + ': ' : ''}${x.detail ?? ''}`), ...(sd.deployables ?? []).map((x: any) => `${x.name ? x.name + ': ' : ''}${x.detail ?? ''}`)].filter(Boolean).join('\n'), tags, uses: maxUses, maxUses, recharge: null, charged: true, destroyed: false, integrated: s.integrated, actions: pcSystemActions(sd), ...(heat ? { heatSelf: heat } : {}) })
  })
  const core = d.frame?.core_system
  if (core) {
    // Core: la parte activa (CORE POWER, 1 por FULL REPAIR, p. 33) con el costo del dato y la pasiva, siempre en efecto
    const active = [core.active_effect, ...(core.active_actions ?? []).map((x: any) => `${x.name}: ${x.detail ?? ''}`)].filter(Boolean).join('\n')
    systems.push({ key: 'core', id: `${d.frame!.id}_core`, name: core.active_name ? `${core.name}: ${core.active_name}` : core.name, kind: 'core', effect: String(active || core.description || ''), tags: core.efficient ? [{ id: 'tg_efficient' }] : [], uses: null, maxUses: null, recharge: null, charged: true, destroyed: false, actions: coreActions(core), coreDuration: coreDuration(core) })
    if (core.passive_effect || core.passive_name || (core.passive_actions ?? []).length) {
      const passive = [core.passive_effect, ...(core.passive_actions ?? []).map((x: any) => `${x.name}: ${x.detail ?? ''}`)].filter(Boolean).join('\n')
      systems.push({ key: 'core:passive', id: `${d.frame!.id}_core_passive`, name: core.passive_name ?? `${core.name} (pasivo)`, kind: 'trait', effect: passive, tags: [], uses: null, maxUses: null, recharge: null, charged: true, destroyed: false, actions: corePassiveActions(core) })
    }
  }
  for (const t of d.frame?.traits ?? []) {
    // rasgos activables: "1/scene", "1/round"… (la escena = el combate); el resto queda como texto
    const per = /(\d+)\s*\/\s*(scene|round|turn|mission)/i.exec(String(t.description ?? ''))
    const n = per ? Number(per[1]) : null
    const effect = [t.description, ...(t.actions ?? []).filter((x: any) => x.detail && x.detail !== t.description).map((x: any) => `${x.name}: ${x.detail}`)].filter(Boolean).join('\n')
    systems.push({ key: `t:${t.name}`, id: `${d.frame!.id}_${t.name}`, name: t.name, kind: 'trait', effect: String(effect), tags: per ? [{ id: `per_${per[2].toLowerCase()}`, val: n }] : [], uses: per && /scene|mission/i.test(per[2]) ? n : null, maxUses: per && /scene|mission/i.test(per[2]) ? n : null, recharge: null, charged: true, destroyed: false, actions: traitActions(t) })
  }
  // Inmunidades incondicionales del dato (`add_resist` con `immunity`, p. ej. INSULATED del Lancaster: inmune a Burn)
  const immune = [...new Set([...(d.frame?.traits ?? []), ...sysIds.map(x => cat.system(x.id)).filter(Boolean)].flatMap((t: any) => (t.add_resist ?? []).filter((x: any) => x.immunity && (x.target ?? 'self') === 'self').map((x: any) => normType(x.immunity))))]
  const c0 = base({
    immune,
    kind: 'pc', side: 'player', name: p.callsign || p.name || 'Piloto', controller, label: `${mech.name || 'Mecha'} · ${d.frame?.name ?? ''}`.trim(),
    ref: { pilotId, mechId: mech.id, frameId: d.frame?.id }, tags: ['Mech'], stats, weapons, systems, mounted: true,
    talents: (p.talents ?? []).map((t: any) => ({ id: String(t.id), rank: Number(t.rank) || 1 }))
  })
  // estado que dejó el combate anterior de la misión (se guarda al terminar; FULL REPAIR lo limpia)
  const cond = mech.condition
  if (cond) {
    Object.assign(c0, { hp: Math.min(cond.hp, stats.hp) || stats.hp, heat: Math.min(cond.heat, stats.heatcap), structure: Math.min(cond.structure, stats.structure), stress: Math.min(cond.stress, stats.stress), repairs: Math.min(cond.repairs, stats.repcap), burn: cond.burn, cp: cond.cp, overchargeCount: cond.overchargeCount })
    for (const x of [...c0.weapons, ...c0.systems]) { if (cond.destroyedItems.includes(x.key)) x.destroyed = true; if (cond.uses[x.key] !== undefined && x.maxUses !== null) x.uses = Math.min(cond.uses[x.key], x.maxUses) }
    if (cond.destroyed) c0.statuses.push('destroyed')
  }
  return c0
}

/** Estado del mecha para guardar en el piloto al terminar el combate. */
export function mechCondition(c: Combatant, combatId?: string) {
  return {
    hp: c.hp, heat: c.heat, structure: c.structure, stress: c.stress, repairs: c.repairs, burn: c.burn, cp: c.cp, overchargeCount: c.overchargeCount,
    destroyed: c.statuses.includes('destroyed'),
    destroyedItems: [...c.weapons, ...c.systems].filter(x => x.destroyed).map(x => x.key),
    uses: Object.fromEntries([...c.weapons, ...c.systems].filter(x => x.maxUses !== null && (x as any).kind !== 'trait').map(x => [x.key, x.uses ?? 0])),
    ...(combatId ? { combatId } : {}), updatedAt: new Date().toISOString()
  }
}

/** Unidad del encuentro como combatiente NPC (lo controla el GM). */
export function buildNpcCombatant(u: UnitInstance, cat: LancerCatalog, players: number): Combatant {
  const cls = cat.getClass(u.classId)
  if (!cls) throw Object.assign(new Error(`Clase NPC desconocida: ${u.classId}`), { statusCode: 400 })
  const t = u.tier, i = t - 1, s = cls.stats ?? {}
  const at = (k: string, d = 0) => num(Array.isArray(s[k]) ? s[k][i] ?? s[k][0] : s[k], d)
  const sizeOpt = s.size?.[i] ?? s.size?.[0] ?? [1]
  const der = deriveUnit(u, cat, players)
  // features: clase (base + opcionales elegidos) y templates (base + opcionales elegidos)
  const fids: string[] = [...(cls.base_features ?? []), ...(cls.optional_features ?? []).filter((x: string) => u.optionalFeatureIds.includes(x))]
  const templateNames: string[] = []
  for (const tid of u.templateIds) {
    const tp = cat.getTemplate(tid); if (!tp) continue
    templateNames.push(tp.name)
    fids.push(...(tp.base_features ?? []), ...(tp.optional_features ?? []).filter((x: string) => u.optionalFeatureIds.includes(x)))
  }
  const feats = [...new Set(fids)].map(id => cat.getFeature(id)).filter(Boolean)
  const bonus = (k: string) => feats.reduce((a: number, f: any) => a + (tierValue(f.bonus?.[k], t) ?? 0), 0)
  const override = (k: string) => { for (const f of feats) { const v = tierValue((f as any).override?.[k], t); if (v !== null) return v } return null }
  const stats: CombatStats = {
    hp: override('hp') ?? at('hp', 1) + bonus('hp'), armor: Math.min(4, at('armor') + bonus('armor')), evasion: at('evade', 5) + bonus('evade'), edef: at('edef', 8) + bonus('edef'),
    speed: at('speed') + bonus('speed'), sensors: at('sensor', 10) + bonus('sensor'), save: at('save', 10) + bonus('save'), heatcap: at('heatcap') + bonus('heatcap'),
    size: override('size') ?? num(sizeOpt[0], 1), structure: Math.max(1, der.structure), stress: Math.max(1, der.stress), repcap: 0,
    techAttack: at('systems'), attackBonus: 0, hull: at('hull'), agi: at('agility'), sys: at('systems'), eng: at('engineering'), tierBonus: t
  }
  const weapons: WeaponState[] = [], systems: SystemState[] = []
  feats.forEach((f: any, n: number) => {
    // valores por tier en tags ("{3/4/5}", p. ej. RELIABLE o KNOCKBACK de NPC): se resuelven al tier de la unidad
    const tags = tagsOf(f).map(g => typeof g.val === 'string' && g.val.includes('/') ? { ...g, val: tierValue(g.val, t) ?? g.val } : g)
    const rech = tagOf(tags, 'tg_recharge'), lim = tagOf(tags, 'tg_limited')
    const common = { recharge: rech ? num(rech.val, 6) : null, charged: true, destroyed: false, uses: lim ? num(lim.val) : null, maxUses: lim ? num(lim.val) : null }
    if (f.type === 'Weapon') {
      const [size, ...rest] = String(f.weapon_type ?? 'Main Rifle').split(' ')
      const opts: string[] | undefined = f.damage_type_options
      weapons.push({
        key: `f${n}`, id: f.id, name: f.name, size, wtype: rest.join(' '), mount: `f${n}`, tags, range: f.range ?? [],
        damage: (f.damage ?? []).map((x: any) => ({ type: normType(/variable/i.test(x.type) && opts?.length ? opts[0] : x.type), val: tierValue(x.damage, t) ?? 0 })),
        attackBonus: tierValue(f.attack_bonus, t) ?? 0, accuracy: tierValue(f.accuracy, t) ?? 0, loaded: true, ...common,
        effect: txt(f.effect), onHit: txt(f.on_hit), ...(opts?.length ? { damageTypeOptions: opts } : {})
      })
    } else {
      systems.push({
        key: `f${n}`, id: f.id, name: f.name, kind: f.type === 'Tech' ? 'tech' : f.type === 'Trait' ? 'trait' : f.type === 'Reaction' ? 'reaction' : 'system',
        effect: [f.trigger ? `Trigger: ${f.trigger}` : '', f.effect ?? ''].filter(Boolean).join('\n'), tags, ...common, actions: npcFeatureActions(f, tags),
        ...(f.type === 'Tech' ? { attackBonus: tierValue(f.attack_bonus, t), accuracy: tierValue(f.accuracy, t) ?? 0, techType: f.tech_type } : {})
      })
    }
  })
  // TRIPWIRES (Seeder, Core Rulebook; texto del LCP y del PDF): "LAY MINES gains RECHARGE 5+"
  if (fids.includes('npcf_tripwires_seeder')) for (const x of systems) if (x.id === 'npcf_lay_mines_seeder') { x.recharge = 5; x.tags = [...x.tags.filter(g => g.id !== 'tg_recharge'), { id: 'tg_recharge', val: 5 }] }
  const resist = [...new Set([...feats.flatMap((f: any) => f.resistance ?? []), ...fids.flatMap(id => PASSIVE_DEFENSES[id]?.resist ?? [])].map(String))]
  const immune = [...new Set([...feats.flatMap((f: any) => f.immunity ?? []), ...fids.flatMap(id => PASSIVE_DEFENSES[id]?.immune ?? [])].map(String))]
  const fset = new Set(fids)
  // SQUAD (Core p. 323): STRENGTH IN NUMBERS da inmunidad a GRAPPLE, RAM, KNOCKBACK y STUNNED; la resistencia depende del ataque (damage.ts)
  const squad = fset.has(SQUAD_STRENGTH) ? { disciplined: fset.has(SQUAD_DISCIPLINED) } : undefined
  if (squad) for (const x of ['Stunned', 'Grapple', 'Ram', 'Knockback']) if (!immune.includes(x)) immune.push(x)
  const group = fset.has(LEGION_TRAIT) ? { kind: 'legion' as const, id: u.id, commandos: fset.has(LEGION_COMMANDOS) }
    : u.templateIds.includes(SPEC_OPS_TEMPLATE) ? { kind: 'specops' as const, id: 'specops' } : undefined
  return base({
    kind: 'npc', side: u.side === 'ally' ? 'player' : 'hostile', name: u.name || cls.name, ...(u.pilotName?.trim() ? { pilotName: u.pilotName.trim().slice(0, 60) } : {}), label: `${cls.name} T${t}${templateNames.length ? ' · ' + templateNames.join(', ') : ''}`,
    ref: { unitId: u.id, classId: u.classId, tier: t, templateIds: u.templateIds }, tags: [String(cls.role ?? '')].filter(Boolean),
    stats, weapons, systems, resist, immune, activations: Math.max(1, der.activations), deployed: !u.reinforcement, revealed: u.side === 'ally' && !u.reinforcement, cp: false,
    notes: der.notes.join('\n'), ...(squad ? { squad } : {}), ...(group ? { group } : {})
  })
}

/**
 * Resistencias e inmunidades permanentes que el LCP solo trae en el texto (sin campo `resistance`/`immunity`).
 * Solo las incondicionales; las que dependen de alcance, adyacencia o estado las aplica la mesa.
 */
export const PASSIVE_DEFENSES: Record<string, { resist?: string[]; immune?: string[]; text: string }> = {
  npcf_shock_plating_barricade: { resist: ['Kinetic'], text: 'The Barricade has Resistance to kinetic damage.' },
  npcf_ablative_shielding_scourer: { resist: ['Energy'], text: 'The Scourer has Resistance to Energy damage.' },
  ingflame_blast_plating_lobber: { resist: ['Explosive'], text: 'The Lobber has Resistance to Explosive and damage from Blast attacks and systems.' },
  npcf_insulated_pyro: { immune: ['Burn'], text: 'The Pyro has Immunity to Burn.' },
  npcf_insulated_veteran: { immune: ['Burn'], text: 'The Veteran gains Immunity to Burn.' },
  encombat_insulated_morningstar: { immune: ['Burn'], text: 'The Morningstar has Immunity to Burn.' },
  npcf_adapt_evade_disengage_hornet: { immune: ['Grapple'], text: 'The Hornet gains Immunity to Grapple and always ignores engagement.' },
  npcf_flier_ship: { immune: ['Immobilized', 'Stunned', 'Prone'], text: 'It gains Immunity to Immobilized, Stunned and Prone.' },
  npcf_superior_frame_ultra: { immune: ['Slowed', 'Shredded', 'Immobilized'], text: 'The Ultra gains Immunity to Slowed, Shredded, and Immobilized.' },
  npcf_superior_reactor_ultra: { immune: ['Stunned', 'Exposed'], text: 'The Ultra gains Immunity to Stunned and Exposed.' },
  npcf_unstoppable_ultra: { immune: ['Knockback', 'Prone'], text: 'The Ultra gains Immunity to all involuntary movement, including Knockback and Prone.' },
  npcf_living_weaponry_exotic: { immune: ['Jammed'], text: 'The Exotic gains Immunity to Jammed.' },
  npcf_supreme_maintenance_ultra: { immune: ['Jammed'], text: 'The Ultra gains Immunity to Jammed' },
  dustgrave_null_perception_coating_spec_ops: { immune: ['Lock On'], text: 'The Spec Ops gains Immunity to Lock On.' },
  dustgrave_quadruped_horror: { immune: ['Prone'], text: 'The Horror gains Immunity to Prone' },
  sirenssong_flying_platform_tempest: { immune: ['Immobilized'], text: 'gains Immunity to Immobilized' },
  'nrfaw-npc_npcf_cqb_training_strider': { immune: ['Slowed', 'Grapple'], text: 'The Strider has IMMUNITY to SLOWED and cannot be GRAPPLED.' }
}
const SQUAD_STRENGTH = 'npcf_strength_in_numbers_squad', SQUAD_DISCIPLINED = 'npcf_disciplined_squad'
const LEGION_TRAIT = 'encombat_legion_legionnaires', LEGION_COMMANDOS = 'encombat_commandos_legionnaires', LEGION_SUPPORT = 'encombat_support_weapon_legionnaires'
const SPEC_OPS_TEMPLATE = 'dustgrave_npct_spec_ops'
/** Legionnaires por Unit (LEGION, Enhanced Combat p. 66). */
export const LEGION_SIZE = 4

/**
 * Unidad del encuentro como combatientes. Los Legionnaires siempre despliegan en Units de 4 (LEGION): la unidad del
 * encuentro es la Unit completa y se arma como 4 personajes. INFERENCIA del proyecto: la potencia de la clase (100) es
 * la de la Unit entera ("A single Unit of Legionnaires provides the average damage of a single Striker NPC").
 * SUPPORT WEAPON: solo un personaje de la Unit lleva el arma de apoyo (el primero).
 */
export function buildNpcCombatants(u: UnitInstance, cat: LancerCatalog, players: number): Combatant[] {
  const first = buildNpcCombatant(u, cat, players)
  if (first.group?.kind !== 'legion') return [first]
  const out = [first, ...Array.from({ length: LEGION_SIZE - 1 }, () => buildNpcCombatant(u, cat, players))]
  const base = first.name
  out.forEach((c, i) => {
    c.name = `${base} ${i + 1}`
    if (i > 0) c.weapons = c.weapons.filter(w => w.id !== LEGION_SUPPORT)
  })
  return out
}

/**
 * El piloto a pie como combatiente (p. 28, 74): HP 6 + GRIT, EVASION 10, E-DEF 10, SIZE 1/2, SPEED 4, ARMOR 0,
 * modificados por el hardsuit; armas de piloto del loadout. BIOLOGICAL: sin HEAT CAP (el calor es daño de energía).
 * Empieza montado (fuera del mapa) y se vincula con su mecha.
 */
export function buildPilotCombatant(pilotId: string, p: PilotData, cat: PcCatalog, controller: string | null, mechCombatantId: string): Combatant {
  const g = grit(p.licenseLevel)
  let hp = 6 + g, evasion = 10, edef = 10, speed = 4, armor = 0
  for (const id of p.loadout?.armor ?? []) {
    for (const b of cat.pilotGear(id)?.bonuses ?? []) {
      const v = Number(b.val) || 0
      if (b.id === 'pilot_hp') hp += v
      if (b.id === 'pilot_armor') armor = b.replace ? v : armor + v
      if (b.id === 'pilot_evasion') evasion = b.replace ? v : evasion + v
      if (b.id === 'pilot_edef') edef = b.replace ? v : edef + v
      if (b.id === 'pilot_speed') speed = b.replace ? v : speed + v
    }
  }
  const weapons: WeaponState[] = (p.loadout?.weapons ?? []).map((ref, i) => {
    const wd = cat.pilotGear(ref.id); if (!wd) return null
    const tags = tagsOf(wd), lim = tagOf(tags, 'tg_limited')
    return {
      key: `pw${i}`, id: wd.id, name: wd.name, size: 'Pilot', wtype: (wd.range ?? []).some((x: any) => x.type === 'Range') ? 'Pilot Ranged' : 'Pilot Melee', mount: `pw${i}`, tags,
      range: wd.range ?? [], damage: (wd.damage ?? []).map((x: any) => ({ type: normType(x.type === 'Variable' && ref.damageType ? ref.damageType : x.type), val: x.val })),
      attackBonus: null, accuracy: 0, loaded: true, uses: lim ? num(lim.val) : null, maxUses: lim ? num(lim.val) : null, recharge: null, charged: true, destroyed: false,
      effect: txt(wd.effect), onHit: txt(wd.on_hit)
    } as WeaponState
  }).filter(Boolean) as WeaponState[]
  const stats: CombatStats = { hp, armor, evasion, edef, speed, sensors: 5, save: 10, heatcap: 0, size: 0.5, structure: 1, stress: 1, repcap: 0, techAttack: 0, attackBonus: g, hull: g, agi: g, sys: g, eng: g, tierBonus: g }
  const saved = p.pilotCondition
  return base({
    ...(saved ? { hp: Math.min(saved.hp, hp) } : {}),
    kind: 'pilot', side: 'player', name: `${p.callsign || p.name || 'Piloto'} (a pie)`, controller, label: 'Piloto', ref: { pilotId }, tags: ['Biological'],
    stats, weapons, cp: false, deployed: false, mounted: true, linkId: mechCombatantId, activations: 0
  })
}

/**
 * Sección destructible de una estructura (p. 67): EVASION 5, 10 HP por cada sección de SIZE 1 (una por hex), ARMOR a criterio del GM
 * (0 por defecto; roca sólida 1–2; búnker, mamparo o casco 3–4). Sin E-DEFENSE: el manual no la define (los objetos son inmunes a tech en el motor).
 */
export function buildSection(opts: { name: string; cells: string[]; height: number; armor?: number; breach?: number | null }): Combatant {
  const n = opts.cells.length, size = Math.max(1, opts.height)
  const stats: CombatStats = { hp: 10 * n, armor: Math.max(0, Math.min(4, Number(opts.armor) || 0)), evasion: 5, edef: 0, speed: 0, sensors: 0, save: 0, heatcap: 0, size, structure: 1, stress: 1, repcap: 0, techAttack: 0, attackBonus: 0, hull: 0, agi: 0, sys: 0, eng: 0, tierBonus: 0 }
  return base({ kind: 'object', side: 'hostile', name: opts.name.slice(0, 60), label: 'Sección de estructura', tags: ['Object', 'Terrain'], stats, cp: false, activations: 0,
    cell: opts.cells[0], section: { cells: [...opts.cells], breach: opts.breach && opts.breach > 0 ? Math.round(opts.breach) : null } })
}

/** Dron o desplegable (p. 105): dron = personaje SIZE 1/2, EVASION 10, 5 HP, ARMOR 0; desplegable = objeto, EVASION 5, 10 HP por SIZE. */
export function buildDeployed(owner: Combatant, opts: { kind: 'drone' | 'object'; name: string; size?: number; hp?: number; evasion?: number; edef?: number; armor?: number; systemKey?: string }): Combatant {
  const drone = opts.kind === 'drone', size = Math.max(0.5, Number(opts.size) || (drone ? 0.5 : 1))
  const hp = Number(opts.hp) || (drone ? 5 : 10 * Math.max(1, Math.ceil(size)))
  const stats: CombatStats = { hp, armor: Number(opts.armor) || 0, evasion: Number(opts.evasion) || (drone ? 10 : 5), edef: Number(opts.edef) || (drone ? 10 : 0), speed: 0, sensors: 0, save: owner.stats.save, heatcap: 0, size, structure: 1, stress: 1, repcap: 0, techAttack: 0, attackBonus: 0, hull: 0, agi: 0, sys: 0, eng: 0, tierBonus: 0 }
  return base({ kind: opts.kind, side: owner.side, name: opts.name.slice(0, 60), controller: owner.controller, ...(owner.shared ? { shared: owner.shared } : {}), label: `${drone ? 'Dron' : 'Desplegable'} de ${owner.name}`, ref: { ...(opts.systemKey ? { unitId: opts.systemKey } : {}) }, tags: [drone ? 'Drone' : 'Deployable'], stats, cp: false, activations: 0, revealed: owner.revealed, linkId: owner.id })
}
