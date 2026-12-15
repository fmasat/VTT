/**
 * Fichas de lectura (Ruleset Lancer): datos ya resueltos para mostrar o imprimir, con el orden de las hojas de COMP/CON.
 * - pilotSheet: piloto + mecha (stats derivados del Character Manager, textos del catálogo).
 * - npcSheet: un combatiente NPC (o dron/desplegable) tal como está en el combate.
 * No calcula reglas nuevas: toma los valores de deriveMech / pilotStats / el estado del combate.
 */
import type { LancerCatalog } from './catalog'
import type { PcCatalog } from './pc/catalog'
import { deriveMech, grit, pilotStats } from './pc/rules'
import type { MechData, PilotData } from './pc/types'
import type { Combatant, RangeEntry, Tag } from './combat/types'

export interface SheetAction { name: string; activation: string; trigger: string; detail: string; frequency: string }
export interface SheetItem {
  name: string
  /** Rótulo chico al lado del nombre: fabricante + tamaño/tipo, "Armor", "Gear", etc. */
  kind: string
  /** Rango y daño en una línea: "Range 10 // 1d6 Kinetic". */
  profile: string
  text: string
  onHit: string
  actions: SheetAction[]
  deployables: { name: string; stats: string; detail: string }[]
  tags: string[]
}
export interface PilotSheet {
  callsign: string; name: string; background: string; licenseLevel: number; grit: number
  hp: number; currentHp: number | null; armor: number; edef: number; evasion: number; speed: number
  mechSkills: { hull: number; agi: number; sys: number; eng: number }
  skills: { name: string; bonus: number }[]
  biography: string; appearance: string; notes: string
  talents: { name: string; rank: number; ranks: { name: string; text: string; actions: SheetAction[] }[] }[]
  coreBonuses: { name: string; text: string }[]
  licenses: { name: string; rank: number }[]
  reserves: { name: string; text: string }[]
  loadout: SheetItem[]
  bond: SheetBond | null
}
export interface SheetBond {
  name: string; xp: number; stress: number; maxStress: number; isBroken: boolean
  majorIdeals: string[]; minorIdeal: string
  answers: { question: string; answer: string }[]
  powers: { name: string; text: string; frequency: string; tag: string }[]
  burdens: { title: string; progress: number; segments: number }[]
  clocks: { title: string; progress: number; segments: number }[]
}
export interface MechSheet {
  name: string; frame: string; manufacturer: string; roles: string[]; size: number
  hull: number; agi: number; sys: number; eng: number
  hp: number; structure: number; heatcap: number; stress: number; repcap: number; armor: number
  attackBonus: number; techAttack: number; save: number; speed: number; edef: number; evasion: number; sensors: number; limitedBonus: number
  /** Estado actual (combate en curso o el que dejó el último combate). null = intacto. */
  current: { hp: number; heat: number; structure: number; stress: number; repairs: number; overshield: number; burn: number; cp: boolean; overcharge: number } | null
  /** Costo en calor de cada OVERCHARGE sucesivo (p. 73). */
  overcharge: string[]
  traits: { name: string; text: string; actions: SheetAction[] }[]
  core: { name: string; text: string; activeName: string; activation: string; activeText: string; passiveName: string; passiveText: string; actions: SheetAction[] } | null
  mounts: { label: string; weapons: SheetItem[] }[]
  systems: SheetItem[]
  notes: string
}
export interface NpcSheet {
  name: string; pilotName: string; className: string; role: string; tier: number | null; templates: string[]; tags: string[]; kind: string
  activations: number; structure: number; hp: number; stress: number; speed: number; heatcap: number; size: number
  hull: number; agi: number; sys: number; eng: number; armor: number; evasion: number; edef: number; sensors: number; save: number; tierBonus: number
  current: { hp: number; heat: number; structure: number; stress: number; burn: number; overshield: number; overcharge: number }
  resist: string[]; immune: string[]
  features: { name: string; kind: string; profile: string; tags: string[]; trigger: string; text: string; onHit: string }[]
}

/** Overcharge: +1, +1d3, +1d6 y +1d6+4 de calor (Core Rulebook p. 73). */
export const OVERCHARGE_TRACK = ['+1', '+1d3', '+1d6', '+1d6+4']

/** HTML de los textos del catálogo → texto plano con viñetas y saltos de línea. */
export function htmlToText(s: any): string {
  // algunos campos vienen como objeto (p. ej. on_hit: { detail, add_status }): se muestra su texto
  if (s && typeof s === 'object') s = s.detail ?? s.description ?? s.effect ?? ''
  return String(s ?? '')
    .replace(/<li[^>]*>/gi, '\n• ').replace(/<\/li>/gi, '').replace(/<\/(p|div|ul|ol|h\d)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

const cap = (s: string) => s.replace(/\b\w/g, m => m.toUpperCase())
const signed = (n: number) => (n >= 0 ? `+${n}` : String(n))

function tagNames(tags: Tag[] | undefined, tagDef: (id: string) => any): string[] {
  return (tags ?? []).map(t => {
    const d = tagDef(t.id)
    if (d?.hidden) return ''
    const name = d?.name ? String(d.name) : cap(String(t.id).replace(/^tg_/, '').replace(/_/g, ' '))
    return name.includes('{VAL}') ? name.replace(/\{VAL\}/g, String(t.val ?? '')) : t.val !== undefined && t.val !== null && t.val !== '' ? `${name} ${t.val}` : name
  }).filter((x, i, a) => x && a.indexOf(x) === i)
}
function rangeText(range: RangeEntry[] | undefined) { return (range ?? []).map(r => `${r.type} ${r.val}`).join(' · ') }
function damageText(dmg: any[] | undefined, chosen?: string) {
  return (dmg ?? []).map(d => { const t = String(d.type ?? ''); return `${d.val ?? d.damage} ${/^variable$/i.test(t) && chosen ? chosen : t ? t[0].toUpperCase() + t.slice(1) : ''}` }).join(' + ')
}
function profileText(range: RangeEntry[] | undefined, dmg: any[] | undefined, chosen?: string) {
  const r = rangeText(range), d = damageText(dmg, chosen)
  return [r, d ? `${d} Damage` : ''].filter(Boolean).join(' // ')
}
function actionsOf(list: any[] | undefined): SheetAction[] {
  return (list ?? []).map(a => ({ name: String(a.name ?? ''), activation: String(a.activation ?? ''), trigger: htmlToText(a.trigger), detail: htmlToText(a.detail), frequency: String(a.frequency ?? '') }))
}
function deployablesOf(list: any[] | undefined) {
  return (list ?? []).map(d => {
    const st = [d.size !== undefined ? `Size ${d.size === 0.5 ? '½' : d.size}` : '', d.hp !== undefined ? `HP ${d.hp}` : '', d.armor ? `Armor ${d.armor}` : '', d.evasion !== undefined ? `Evasion ${d.evasion}` : '', d.edef !== undefined ? `E-Def ${d.edef}` : '', d.range ? rangeText(d.range) : ''].filter(Boolean).join(' · ')
    return { name: `${d.name}${d.type ? ` (${d.type})` : ''}`, stats: st, detail: htmlToText(d.detail) }
  })
}

// ---------------------------------------------------------------- piloto
export function pilotSheet(p: PilotData, cat: PcCatalog): PilotSheet {
  const st = pilotStats(p, cat), tag = (id: string) => cat.tag(id)
  const bg = cat.background(p.background)
  const loadout: SheetItem[] = []
  const gearItem = (d: any, kind: string, chosen?: string): SheetItem => ({
    name: d.name, kind, profile: kind === 'Weapon' ? profileText(d.range, d.damage, chosen) : '', text: htmlToText(d.effect ?? d.description), onHit: htmlToText(d.on_hit),
    actions: actionsOf(d.actions), deployables: deployablesOf(d.deployables), tags: tagNames(d.tags, tag)
  })
  for (const id of p.loadout?.armor ?? []) {
    const d = cat.pilotGear(id); if (!d) continue
    const it = gearItem(d, 'Armor')
    // la armadura muestra sus bonos como en COMP/CON (Armor, E-Def, Evasion, HP, Speed)
    it.profile = (d.bonuses ?? []).map((b: any) => {
      const lbl: Record<string, string> = { pilot_hp: 'HP', pilot_armor: 'Armor', pilot_evasion: 'Evasion', pilot_edef: 'E-Def', pilot_speed: 'Speed' }
      return lbl[b.id] ? `${lbl[b.id]} ${b.replace ? b.val : signed(Number(b.val))}` : ''
    }).filter(Boolean).join(' · ')
    loadout.push(it)
  }
  for (const w of p.loadout?.weapons ?? []) { const d = cat.pilotGear(w.id); if (d) loadout.push(gearItem(d, 'Weapon', w.damageType)) }
  for (const id of p.loadout?.gear ?? []) { const d = cat.pilotGear(id); if (d) loadout.push(gearItem(d, 'Gear')) }
  return {
    callsign: p.callsign, name: p.name, background: bg?.name ?? String(p.background ?? ''), licenseLevel: p.licenseLevel, grit: grit(p.licenseLevel),
    hp: st.hp, currentHp: p.pilotCondition ? p.pilotCondition.hp : null, armor: st.armor, edef: st.edef, evasion: st.evasion, speed: st.speed,
    mechSkills: { ...p.mechSkills },
    skills: p.skills.map(s => ({ name: s.custom?.name ?? cat.skill(s.id)?.name ?? s.id, bonus: 2 * s.rank })),
    biography: htmlToText(p.history), appearance: htmlToText(p.appearance), notes: htmlToText(p.notes),
    talents: p.talents.map(t => {
      const d = cat.talent(t.id)
      return { name: d?.name ?? t.id, rank: t.rank, ranks: (d?.ranks ?? []).slice(0, t.rank).map((r: any) => ({ name: String(r.name ?? ''), text: htmlToText(r.description), actions: actionsOf(r.actions) })) }
    }),
    coreBonuses: p.coreBonuses.map(id => { const d = cat.coreBonus(id); return { name: d?.name ?? id, text: htmlToText(d?.effect ?? d?.description) } }),
    licenses: p.licenses.map(l => ({ name: cat.license(l.id)?.name ?? cat.frame(l.id)?.name ?? l.id, rank: l.rank })),
    reserves: p.reserves.map(id => { const d = cat.reserve(id); return { name: d?.name ?? id, text: htmlToText(d?.description) } }),
    loadout,
    bond: bondSheet(p, cat)
  }
}

// ---------------------------------------------------------------- mecha
const MOUNT_LABEL: Record<string, string> = { 'Main': 'Main Mount', 'Heavy': 'Heavy Mount', 'Flex': 'Flex Mount', 'Aux/Aux': 'Aux/Aux Mount', 'Main/Aux': 'Main/Aux Mount', 'Integrated': 'Integrated Mount', 'Superheavy': 'Superheavy Mount' }

function bondSheet(p: PilotData, cat: PcCatalog): SheetBond | null {
  const b = p.bond; if (!b) return null
  const d = cat.bond(b.bondId)
  const clock = (c: any) => ({ title: c.title, progress: c.progress, segments: c.segments })
  return {
    name: d?.name ?? b.bondId, xp: b.xp, stress: b.stress, maxStress: b.maxStress, isBroken: b.isBroken,
    majorIdeals: d?.major_ideals ?? [], minorIdeal: b.minorIdeal,
    answers: (d?.questions ?? []).map((q: any, i: number) => ({ question: q.question, answer: b.answers[i] ?? '' })),
    powers: b.powers.map(x => {
      const pw = (cat.bond(x.origin)?.powers ?? []).find((y: any) => y.name === x.name)
      const tag = [pw?.veteran ? 'veteran' : '', pw?.master ? 'master' : '', x.origin !== b.bondId ? `de ${cat.bond(x.origin)?.name ?? x.origin}` : ''].filter(Boolean).join(' · ')
      return { name: x.name, text: htmlToText(pw?.description), frequency: pw?.frequency ?? '', tag }
    }),
    burdens: b.burdens.map(clock), clocks: b.clocks.filter(c => !c.gmOnly).map(clock)
  }
}

export function mechSheet(p: PilotData, mech: MechData, cat: PcCatalog, live?: Combatant | null): MechSheet | null {
  const d = deriveMech(p, mech, cat)
  if (!d.stats || !d.frame) return null
  const s = d.stats, tag = (id: string) => cat.tag(id), f = cat.frame(mech.frameId)
  const weaponItem = (w: any, wd: any): SheetItem => {
    const prof = wd.profiles?.length ? wd.profiles : [wd]
    const mod = w.modId ? cat.mod(w.modId) : null
    return {
      name: wd.name, kind: `${wd.source ?? ''} ${wd.mount ?? ''} ${wd.type ?? ''}`.trim(),
      profile: prof.map((x: any) => `${prof.length > 1 && x.name ? x.name + ': ' : ''}${profileText(x.range ?? wd.range, x.damage ?? wd.damage, w.damageType)}`).join('\n'),
      text: [htmlToText(wd.effect ?? prof[0]?.effect), mod ? `Mod: ${mod.name} — ${htmlToText(mod.effect)}` : ''].filter(Boolean).join('\n'),
      onHit: htmlToText(wd.on_hit ?? prof[0]?.on_hit), actions: actionsOf(wd.actions), deployables: deployablesOf(wd.deployables),
      tags: tagNames([...(wd.tags ?? []), ...(prof[0]?.tags ?? [])], tag)
    }
  }
  const mounts = d.mounts.map((m: any) => {
    const ws = m.type === 'Integrated'
      ? (m.integratedId ? [cat.weapon(m.integratedId)].filter(Boolean).map((wd: any) => weaponItem({}, wd)) : [])
      : m.weapons.map((w: any) => { const wd = cat.weapon(w.id); return wd ? weaponItem(w, wd) : null }).filter(Boolean)
    return { label: m.lockedBy ? `${MOUNT_LABEL[m.type] ?? m.type} (ocupado por arma superpesada)` : MOUNT_LABEL[m.type] ?? `${m.type} Mount`, weapons: ws as SheetItem[] }
  })
  const sysItems = [...mech.systems.map(id => ({ id, integrated: false })), ...d.integratedSystems.map((x: any) => ({ id: x.id, integrated: true }))]
  const systems: SheetItem[] = sysItems.map(x => {
    const sd = cat.system(x.id); if (!sd) return null
    return { name: sd.name, kind: `${x.integrated ? 'Integrado · ' : ''}${sd.source ?? ''} ${sd.type ?? 'System'}`.trim(), profile: '', text: htmlToText(sd.effect), onHit: '', actions: actionsOf(sd.actions), deployables: deployablesOf(sd.deployables), tags: tagNames(sd.tags, tag) }
  }).filter(Boolean) as SheetItem[]
  const cs = f.core_system
  const cond = live ? { hp: live.hp, heat: live.heat, structure: live.structure, stress: live.stress, repairs: live.repairs, overshield: live.overshield, burn: live.burn, cp: live.cp, overcharge: live.overchargeCount }
    : mech.condition ? { hp: mech.condition.hp, heat: mech.condition.heat, structure: mech.condition.structure, stress: mech.condition.stress, repairs: mech.condition.repairs, overshield: 0, burn: mech.condition.burn, cp: mech.condition.cp, overcharge: mech.condition.overchargeCount }
    : null
  return {
    name: mech.name, frame: f.name, manufacturer: f.source ?? '', roles: f.mechtype ?? [], size: s.size,
    hull: p.mechSkills.hull, agi: p.mechSkills.agi, sys: p.mechSkills.sys, eng: p.mechSkills.eng,
    hp: s.hp, structure: s.structure, heatcap: s.heatcap, stress: s.stress, repcap: s.repcap, armor: s.armor,
    attackBonus: s.attack_bonus, techAttack: s.tech_attack, save: s.save, speed: s.speed, edef: s.edef, evasion: s.evasion, sensors: s.sensor_range, limitedBonus: s.limited_bonus,
    current: cond, overcharge: OVERCHARGE_TRACK,
    traits: (f.traits ?? []).map((t: any) => ({ name: t.name, text: htmlToText(t.description), actions: actionsOf(t.actions ?? t.active_actions) })),
    core: cs ? {
      name: cs.name, text: htmlToText(cs.description), activeName: cs.active_name ?? '', activation: cs.activation ?? '', activeText: htmlToText(cs.active_effect),
      passiveName: cs.passive_name ?? '', passiveText: htmlToText(cs.passive_effect), actions: actionsOf([...(cs.passive_actions ?? []), ...(cs.active_actions ?? [])])
    } : null,
    mounts, systems, notes: htmlToText(mech.notes)
  }
}

// ---------------------------------------------------------------- NPC (y drones/desplegables)
const FEATURE_KIND: Record<string, string> = { system: 'System', tech: 'Tech', trait: 'Trait', reaction: 'Reaction', core: 'Core', talent: 'Talent' }

export function npcSheet(c: Combatant, cat: LancerCatalog | null, tagDef: (id: string) => any): NpcSheet {
  const cls = c.ref.classId && cat ? cat.getClass(c.ref.classId) : null
  const templates = (c.ref.templateIds ?? []).map(id => cat?.getTemplate(id)?.name ?? id)
  const s = c.stats
  const features: NpcSheet['features'] = []
  for (const w of c.weapons) {
    const extra = [w.attackBonus !== null ? `${signed(w.attackBonus)} ATK` : '', w.accuracy > 0 ? `+${w.accuracy} ACC` : w.accuracy < 0 ? `${-w.accuracy} DIFF` : ''].filter(Boolean).join(' · ')
    features.push({
      name: w.name, kind: `${w.size} ${w.wtype}`.trim(), profile: [rangeText(w.range), w.damage.map(x => `${x.val} ${x.type}`).join(' + '), extra].filter(Boolean).join(' // '),
      tags: tagNames(w.tags, tagDef), trigger: '', text: htmlToText(w.effect), onHit: htmlToText(w.onHit)
    })
  }
  for (const x of c.systems) {
    const f = cat?.getFeature(x.id) as any
    const extra = x.kind === 'tech' ? [x.attackBonus !== null && x.attackBonus !== undefined ? `${signed(x.attackBonus)} ATK` : '', x.accuracy ? `+${x.accuracy} ACC` : ''].filter(Boolean).join(' · ') : ''
    features.push({
      name: x.name, kind: f?.type ?? FEATURE_KIND[x.kind] ?? x.kind, profile: extra, tags: tagNames(x.tags, tagDef),
      trigger: htmlToText(f?.trigger), text: htmlToText(f ? f.effect : x.effect), onHit: ''
    })
  }
  return {
    name: c.name, pilotName: c.pilotName ?? '', className: cls?.name ?? (c.kind === 'drone' ? 'Dron' : c.kind === 'object' ? 'Desplegable' : c.label), role: String(cls?.role ?? c.tags[0] ?? ''),
    tier: c.ref.tier ?? null, templates, tags: c.tags, kind: c.kind,
    activations: c.activations, structure: s.structure, hp: s.hp, stress: s.stress, speed: s.speed, heatcap: s.heatcap, size: s.size,
    hull: s.hull, agi: s.agi, sys: s.sys, eng: s.eng, armor: s.armor, evasion: s.evasion, edef: s.edef, sensors: s.sensors, save: s.save, tierBonus: s.tierBonus,
    current: { hp: c.hp, heat: c.heat, structure: c.structure, stress: c.stress, burn: c.burn, overshield: c.overshield, overcharge: c.overchargeCount },
    resist: c.resist, immune: c.immune, features
  }
}

/**
 * Quién puede abrir la ficha de un combatiente (decisión del proyecto):
 * - GM: todas.
 * - Jugadores: PJ, pilotos y todo lo del bando de los jugadores (aliados, drones propios) directamente;
 *   NPC hostiles solo si están escaneados (SCAN, p. 70, o marcados por el GM) y visibles en el campo.
 */
export function canViewSheet(c: Combatant, viewer: { role: string; userId: string }): boolean {
  if (viewer.role === 'gm') return true
  if (c.kind === 'pc' || c.side === 'player') return true
  return !!c.scanned && c.revealed && c.deployed
}
