/**
 * Reglas de creación y avance de PJ (Lancer Core Rulebook, sección 1) y armado de mechas.
 * Referencias: tabla de niveles p. 19; creación de piloto p. 18 y 28; estadísticas de piloto p. 28 y 74;
 * mech skills y GRIT p. 34-35; montajes p. 32; core bonuses p. 34; licencias p. 30-31.
 * Las bonificaciones de ítems se leen de los campos estructurados del contenido (formato LCP).
 */
import type { PcCatalog } from './catalog'
import type { Issue, MechData, PilotData } from './types'
import { weaponConfigSpec } from './weapon-config'

export const MAX_LL = 12
export const grit = (ll: number) => Math.ceil(ll / 2) // p. 13 y 18: mitad del LL redondeada hacia arriba

/** Tabla de niveles (p. 19). */
export function progression(ll: number) {
  return { grit: grit(ll), mechSkillPoints: 2 + ll, licenseRanks: ll, talentRanks: 3 + ll, coreBonuses: Math.floor(ll / 3), triggerPoints: 8 + 2 * ll }
}

// ---------------------------------------------------------------- bonificaciones
const CONDITION_KEYS = ['weapon_types', 'damage_types', 'range_types', 'weapon_sizes', 'condition']
export interface BonusEntry { id: string; val: any; replace?: boolean; source: string; conditional: boolean; accuracy?: number; raw: any }

/** Evalúa valores como "-{grit}" o "{ll}+1". Solo admite números, + y -. */
export function evalVal(v: any, ctx: { grit: number; ll: number }): number | null {
  if (typeof v === 'number') return v
  if (typeof v !== 'string') return null
  const s = v.replace(/\{grit\}/g, String(ctx.grit)).replace(/\{ll\}/g, String(ctx.ll)).replace(/\s+/g, '')
  if (!/^[-+]?\d+([-+]\d+)*$/.test(s)) return null
  return s.match(/[-+]?\d+/g)!.reduce((a, b) => a + Number(b), 0)
}

function bonusesOf(item: any, source: string): BonusEntry[] {
  return (item?.bonuses ?? []).map((b: any) => ({
    id: b.id, val: b.val, replace: !!(b.replace || b.overwrite), source, raw: b,
    conditional: CONDITION_KEYS.some(k => b[k] !== undefined && b[k] !== null && !(Array.isArray(b[k]) && b[k].length === 0)),
    ...(b.accuracy !== undefined ? { accuracy: b.accuracy } : {})
  }))
}

const talentRank = (p: PilotData, id: string) => p.talents.find(t => t.id === id)?.rank ?? 0
const licenseRank = (p: PilotData, id: string) => p.licenses.find(l => l.id === id)?.rank ?? 0

/** Bonificaciones del piloto que no dependen del mecha: reservas, equipo de piloto y talentos. */
function pilotLevelBonuses(p: PilotData, cat: PcCatalog): BonusEntry[] {
  const out: BonusEntry[] = []
  for (const id of p.reserves) { const r = cat.reserve(id); if (r) out.push(...bonusesOf(r, `Reserva: ${r.name}`)) }
  for (const id of [...p.loadout.armor, ...p.loadout.gear, ...p.loadout.weapons.map(w => w.id)]) { const g = cat.pilotGear(id); if (g) out.push(...bonusesOf(g, `Equipo: ${g.name}`)) }
  for (const t of p.talents) {
    const d = cat.talent(t.id); if (!d) continue
    ;(d.ranks ?? []).slice(0, t.rank).forEach((r: any, i: number) => out.push(...bonusesOf(r, `Talento: ${d.name} ${'I'.repeat(i + 1)}`)))
  }
  return out
}
const sumBonus = (list: BonusEntry[], id: string, ctx: { grit: number; ll: number }) =>
  list.filter(b => b.id === id && !b.conditional).reduce((a, b) => a + (evalVal(b.val, ctx) ?? 0), 0)

// ---------------------------------------------------------------- presupuestos del piloto
export function pilotBudgets(p: PilotData, cat: PcCatalog) {
  const prog = progression(p.licenseLevel)
  const ctx = { grit: prog.grit, ll: p.licenseLevel }
  const b = pilotLevelBonuses(p, cat)
  return {
    progression: prog,
    triggers: { used: p.skills.reduce((a, s) => a + 2 * s.rank, 0), total: prog.triggerPoints + 2 * sumBonus(b, 'skill_point', ctx), max: 6 },
    mechSkills: { used: p.mechSkills.hull + p.mechSkills.agi + p.mechSkills.sys + p.mechSkills.eng, total: prog.mechSkillPoints + sumBonus(b, 'mech_skill_point', ctx), max: 6 },
    talents: { used: p.talents.reduce((a, t) => a + t.rank, 0), total: prog.talentRanks + sumBonus(b, 'talent_point', ctx), max: 3 },
    licenses: { used: p.licenses.reduce((a, l) => a + l.rank, 0), total: prog.licenseRanks + sumBonus(b, 'license_point', ctx), max: 3 },
    coreBonuses: { used: p.coreBonuses.length, total: prog.coreBonuses + sumBonus(b, 'cb_point', ctx) },
    pilotArmor: { used: p.loadout.armor.length, total: 1 },
    pilotWeapons: { used: p.loadout.weapons.length, total: 2 + sumBonus(b, 'pilot_weapon_slots', ctx) },
    pilotGear: { used: p.loadout.gear.length, total: 3 + sumBonus(b, 'pilot_gear_slots', ctx) }
  }
}

/** Estadísticas del piloto a pie (p. 28 y 74). Las armaduras reemplazan Evasión, E-Def y Velocidad. */
export function pilotStats(p: PilotData, cat: PcCatalog) {
  const g = grit(p.licenseLevel), ctx = { grit: g, ll: p.licenseLevel }
  const b = pilotLevelBonuses(p, cat).filter(x => !x.conditional)
  const stat = (id: string, base: number) => {
    const rep = b.filter(x => x.id === id && x.replace)
    const start = rep.length ? (evalVal(rep[rep.length - 1].val, ctx) ?? base) : base
    return start + b.filter(x => x.id === id && !x.replace).reduce((a, x) => a + (evalVal(x.val, ctx) ?? 0), 0)
  }
  return { hp: stat('pilot_hp', 6 + g), armor: stat('pilot_armor', 0), evasion: stat('pilot_evasion', 10), edef: stat('pilot_edef', 10), speed: stat('pilot_speed', 4), size: 0.5, grit: g }
}

// ---------------------------------------------------------------- disponibilidad de ítems
export interface Availability { ok: boolean; via: string; reason?: string }

/** Ítems que dan los talentos: armas/sistemas integrados y equipo especial por rango. */
function talentGrants(p: PilotData, cat: PcCatalog) {
  const integrated: { id: string; source: string }[] = [], special = new Set<string>()
  for (const t of p.talents) {
    const d = cat.talent(t.id); if (!d) continue
    for (const r of (d.ranks ?? []).slice(0, t.rank)) {
      for (const id of r.integrated ?? []) integrated.push({ id, source: `Talento: ${d.name}` })
      for (const id of r.special_equipment ?? []) special.add(id)
    }
  }
  return { integrated, special }
}

export function availability(item: any, p: PilotData, cat: PcCatalog): Availability {
  if (!item) return { ok: false, via: '', reason: 'No existe en el catálogo' }
  if (p.specialEquipment.includes(item.id)) return { ok: true, via: 'Equipo especial otorgado por el GM' }
  if (talentGrants(p, cat).special.has(item.id)) return { ok: true, via: 'Equipo especial de talento' }
  if (item.talent_item || item.talent_id) {
    const r = talentRank(p, item.talent_id)
    return r >= (item.talent_rank ?? 1) ? { ok: true, via: `Talento ${cat.talent(item.talent_id)?.name ?? item.talent_id}` } : { ok: false, via: '', reason: `Requiere el talento ${cat.talent(item.talent_id)?.name ?? item.talent_id} rango ${item.talent_rank ?? 1}` }
  }
  const intoFrame = cat.integratedIn(item.id)
  if (intoFrame) return { ok: false, via: '', reason: `Arma integrada del frame ${cat.frame(intoFrame)?.name ?? intoFrame}: viene con su core system, no se monta aparte` }
  if (item.source === 'EXOTIC') return { ok: false, via: '', reason: 'Equipo exótico: requiere que el GM lo otorgue (equipo especial)' }
  if (Number(item.license_level ?? 0) === 0 && (!item.license_id || item.license === 'GMS' || item.source === 'GMS' || cat.frame(item.license_id)?.license_level === 0))
    return { ok: true, via: 'GMS (disponible desde LL0)' }
  if (!item.license_id) return { ok: false, via: '', reason: 'Sin licencia asociada en los datos' }
  const have = licenseRank(p, item.license_id), need = Number(item.license_level ?? 1)
  const lic = cat.license(item.license_id)?.name ?? item.license ?? item.license_id
  return have >= need ? { ok: true, via: `Licencia ${lic} ${'I'.repeat(need)}` } : { ok: false, via: '', reason: `Requiere licencia ${lic} rango ${'I'.repeat(need)} (tienes ${have})` }
}

// ---------------------------------------------------------------- montajes
export type MountType = 'Main' | 'Heavy' | 'Aux/Aux' | 'Main/Aux' | 'Flex' | 'Aux' | 'Integrated'
export interface MountInfo { key: string; type: MountType; source: string; integratedId?: string; noMods?: boolean; accuracy?: number }

/** Montajes del mecha: frame + core bonuses que agregan o cambian montajes + integrados (p. 32, 119). */
export function computeMounts(frame: any, p: PilotData, mech: MechData, cat: PcCatalog): MountInfo[] {
  const mounts: MountInfo[] = (frame?.mounts ?? []).map((t: string, i: number) => ({ key: `m${i}`, type: t as MountType, source: 'Frame' }))
  const has = (id: string) => p.coreBonuses.includes(id)
  if (has('cb_mount_retrofitting') && mech.retrofitMount) { const m = mounts.find(x => x.key === mech.retrofitMount); if (m) { m.type = 'Main/Aux'; m.source = 'Mount Retrofitting' } }
  if (has('cb_improved_armament') && mounts.length < 3) mounts.push({ key: 'ia', type: 'Flex', source: 'Improved Armament' })
  if (has('cb_integrated_weapon')) mounts.push({ key: 'iw', type: 'Aux', source: 'Integrated Weapon', noMods: true })
  if (has('cb_auto_stabilizing_hardpoints') && mech.stabilizedMount) { const m = mounts.find(x => x.key === mech.stabilizedMount); if (m) m.accuracy = 1 }
  ;(frame?.core_system?.integrated ?? []).forEach((id: string, i: number) => mounts.push({ key: `fi${i}`, type: 'Integrated', source: 'Core System', integratedId: id }))
  const tg = talentGrants(p, cat)
  tg.integrated.filter(x => cat.weapon(x.id)).forEach((x, i) => mounts.push({ key: `ti${i}`, type: 'Integrated', source: x.source, integratedId: x.id }))
  return mounts
}

/** Composición válida de cada tipo de montaje (p. 32). Devuelve un mensaje si no es válida. */
export function checkMountFit(type: MountType, sizes: string[]): string | null {
  const n = sizes.length, aux = sizes.filter(x => x === 'Auxiliary').length, main = sizes.filter(x => x === 'Main').length
  const only = (ok: string[]) => sizes.every(x => ok.includes(x))
  switch (type) {
    case 'Main': return n <= 1 && only(['Main', 'Auxiliary']) ? null : 'un montaje Main admite una sola arma Main o Auxiliary'
    case 'Heavy': return n <= 1 && only(['Superheavy', 'Heavy', 'Main', 'Auxiliary']) ? null : 'un montaje Heavy admite una sola arma Heavy, Main o Auxiliary (o una Superheavy junto con otro montaje)'
    case 'Aux/Aux': return n <= 2 && aux === n ? null : 'un montaje Aux/Aux admite hasta dos armas Auxiliary'
    case 'Main/Aux': return n <= 2 && only(['Main', 'Auxiliary']) && main <= 1 ? null : 'un montaje Main/Aux admite una Main y una Auxiliary, o dos Auxiliary'
    case 'Flex': return (n <= 1 && only(['Main', 'Auxiliary'])) || (n <= 2 && aux === n) ? null : 'un montaje Flex admite una Main o hasta dos Auxiliary'
    case 'Aux': return n <= 1 && aux === n ? null : 'este montaje integrado admite una sola arma Auxiliary'
    default: return 'en un montaje integrado no se pueden instalar armas'
  }
}
export const mountSlotCount = (t: MountType) => (t === 'Aux/Aux' || t === 'Main/Aux' || t === 'Flex' ? 2 : t === 'Integrated' ? 0 : 1)

// ---------------------------------------------------------------- mecha derivado
const hasTag = (item: any, tag: string) => (item?.tags ?? item?.profiles?.[0]?.tags ?? []).some((t: any) => t.id === tag)
const tagVal = (item: any, tag: string) => (item?.tags ?? item?.profiles?.[0]?.tags ?? []).find((t: any) => t.id === tag)?.val

export function deriveMech(p: PilotData, mech: MechData, cat: PcCatalog) {
  const issues: Issue[] = []
  const err = (code: string, message: string, page?: string) => issues.push({ level: 'error', code, message, ref: mech.id, page })
  const warn = (code: string, message: string, page?: string) => issues.push({ level: 'warning', code, message, ref: mech.id, page })
  const pend = (code: string, message: string, page?: string) => issues.push({ level: 'pending', code, message, ref: mech.id, page })
  const frame = cat.frame(mech.frameId)
  if (!frame) { err('frame_missing', `Frame desconocido: ${mech.frameId}`); return { mechId: mech.id, frame: null, issues, stats: null } as any }

  const fa = availability({ ...frame, license_level: frame.license_level }, p, cat)
  if (!fa.ok) err('frame_unlicensed', `${frame.name}: ${fa.reason}`, 'p. 30')
  const g = grit(p.licenseLevel), ctx = { grit: g, ll: p.licenseLevel }
  const ms = p.mechSkills

  // bonificaciones aplicables al mecha
  const bonuses: BonusEntry[] = []
  ;(frame.traits ?? []).forEach((t: any) => bonuses.push(...bonusesOf(t, `Trait: ${t.name}`)))
  for (const id of p.coreBonuses) { const c = cat.coreBonus(id); if (c) bonuses.push(...bonusesOf(c, `Core bonus: ${c.name}`)) }
  bonuses.push(...pilotLevelBonuses(p, cat).filter(b => !b.id.startsWith('pilot_') && !b.id.endsWith('_point') && !b.id.endsWith('_slots')))
  const tg = talentGrants(p, cat)
  const integratedSystems = tg.integrated.filter(x => cat.system(x.id) && !cat.weapon(x.id))
  const sysItems = [...mech.systems.map(id => ({ id, integrated: false, source: '' })), ...integratedSystems.map(x => ({ id: x.id, integrated: true, source: x.source }))]
  for (const s of sysItems) { const d = cat.system(s.id); if (d) bonuses.push(...bonusesOf(d, `Sistema: ${d.name}`)) }
  for (const w of mech.weapons) { const m = w.modId ? cat.mod(w.modId) : null; if (m) bonuses.push(...bonusesOf(m, `Mod: ${m.name}`)) }

  const fs = frame.stats ?? {}
  const breakdown: Record<string, { label: string; val: number }[]> = {}
  const stat = (key: string, base: number, parts: [string, number][], bonusId?: string) => {
    const lines = [{ label: 'Frame', val: base }, ...parts.filter(([, v]) => v !== 0).map(([label, val]) => ({ label, val }))]
    let total = lines.reduce((a, l) => a + l.val, 0)
    for (const b of bonuses.filter(b => b.id === (bonusId ?? key) && !b.conditional && b.val !== undefined)) {
      const v = evalVal(b.val, ctx); if (v === null) continue
      if (b.replace) { lines.push({ label: `${b.source} (reemplaza)`, val: v - total }); total = v } else { lines.push({ label: b.source, val: v }); total += v }
    }
    breakdown[key] = lines
    return total
  }
  const stats: Record<string, number> = {
    hp: stat('hp', fs.hp ?? 0, [['GRIT', g], ['HULL ×2', 2 * ms.hull]]),
    repcap: stat('repcap', fs.repcap ?? 0, [['HULL ÷2', Math.floor(ms.hull / 2)]]),
    evasion: stat('evasion', fs.evasion ?? 0, [['AGILITY', ms.agi]]),
    speed: stat('speed', fs.speed ?? 0, [['AGILITY ÷2', Math.floor(ms.agi / 2)]]),
    edef: stat('edef', fs.edef ?? 0, [['SYSTEMS', ms.sys]]),
    tech_attack: stat('tech_attack', fs.tech_attack ?? 0, [['SYSTEMS', ms.sys]]),
    sp: stat('sp', fs.sp ?? 0, [['GRIT', g], ['SYSTEMS ÷2', Math.floor(ms.sys / 2)]]),
    heatcap: stat('heatcap', fs.heatcap ?? 0, [['ENGINEERING', ms.eng]]),
    limited_bonus: stat('limited_bonus', 0, [['ENGINEERING ÷2', Math.floor(ms.eng / 2)]]),
    save: stat('save', fs.save ?? 10, [['GRIT', g]]),
    attack_bonus: stat('attack_bonus', 0, [['GRIT', g]], 'attack'),
    sensor_range: stat('sensor_range', fs.sensor_range ?? 0, [], 'sensor'),
    armor: stat('armor', fs.armor ?? 0, []),
    size: stat('size', fs.size ?? 1, []),
    structure: stat('structure', fs.structure ?? 4, []),
    stress: stat('stress', fs.stress ?? 4, [])
  }
  if (stats.armor > 4) { warn('armor_cap', `Armor ${stats.armor} supera el máximo de 4; se limita a 4.`, 'p. 32'); stats.armor = 4 }
  if (stats.size > 3) { stats.size = 3 }

  // montajes y armas
  const mounts = computeMounts(frame, p, mech, cat)
  if (p.coreBonuses.includes('cb_mount_retrofitting') && !mech.retrofitMount) pend('retrofit_choice', 'Mount Retrofitting: elige qué montaje se reemplaza por Main/Aux.', 'p. 119')
  if (p.coreBonuses.includes('cb_auto_stabilizing_hardpoints') && !mech.stabilizedMount) pend('stabilized_choice', 'Auto-Stabilizing Hardpoints: elige el montaje que gana +1 Accuracy.', 'p. 119')
  const locked = new Map<string, string>()
  for (const w of mech.weapons) if (w.lockMount) locked.set(w.lockMount, w.id)
  const mountView = mounts.map(m => {
    const slots = mech.weapons.filter(w => w.mount === m.key).sort((a, b) => a.slot - b.slot)
    return { ...m, slotCount: mountSlotCount(m.type), lockedBy: locked.get(m.key) ?? null, weapons: slots }
  })
  let spUsed = 0
  const uniqueSeen = new Map<string, number>()
  for (const w of mech.weapons) {
    const d = cat.weapon(w.id)
    const m = mounts.find(x => x.key === w.mount)
    if (!d) { err('weapon_missing', `Arma desconocida: ${w.id}`); continue }
    if (!m || m.type === 'Integrated') { err('mount_missing', `${d.name}: el montaje ${w.mount} no existe en este mecha.`, 'p. 32'); continue }
    const av = availability(d, p, cat); if (!av.ok) err('weapon_unlicensed', `${d.name}: ${av.reason}`, 'p. 30')
    if (d.mount === 'Ship-class') err('weapon_ship', `${d.name}: arma de clase nave, no se puede montar en un mecha.`)
    if (mech.weapons.some(x => x !== w && x.mount === w.mount && x.slot === w.slot)) err('slot_taken', `${d.name}: la ranura ${w.slot + 1} de ${m.type} ya está ocupada.`, 'p. 32')
    if (locked.has(w.mount) && locked.get(w.mount) !== w.id) err('mount_locked', `${m.type} (${m.key}) está ocupado por un arma superpesada.`, 'p. 32')
    if (d.mount === 'Superheavy') {
      const partner = w.lockMount ? mounts.find(x => x.key === w.lockMount) : undefined
      if (!partner || partner.key === w.mount || partner.type === 'Integrated') err('superheavy_partner', `${d.name}: un arma superpesada requiere un montaje Heavy y otro montaje adicional.`, 'p. 32')
      else if (mech.weapons.some(x => x.mount === partner.key)) err('superheavy_partner_busy', `${d.name}: el montaje adicional (${partner.type}) debe estar vacío.`, 'p. 32')
    }
    if (hasTag(d, 'tg_unique')) uniqueSeen.set(d.id, (uniqueSeen.get(d.id) ?? 0) + 1)
    spUsed += Number(d.sp ?? 0)
    const vary = (d.damage ?? d.profiles?.[0]?.damage ?? []).some((x: any) => String(x.type).toLowerCase() === 'variable')
    if (vary && !w.damageType) pend('damage_type', `${d.name}: elige el tipo de daño.`)
    const spec = weaponConfigSpec(d)
    if (spec?.weaponTypes && !w.config?.weaponType) pend('weapon_type', `${d.name}: elige el tipo de arma (al instalarla o en cada FULL REPAIR).`)
    if (spec?.weaponTypes && w.config?.weaponType && !spec.weaponTypes.includes(w.config.weaponType)) err('weapon_type_bad', `${d.name}: tipo de arma inválido (${w.config.weaponType}).`)
    if (spec?.dice && w.config?.maxUses == null) pend('weapon_uses', `${d.name}: tira ${spec.dice} para sus usos LIMITED.`)
    if (spec?.tweaks) {
      const n = (w.config?.tweaks ?? []).filter(x => spec.tweaks!.options.some(o => o.id === x)).length
      if (n < spec.tweaks.choose) pend('weapon_tweaks', `${d.name}: elige ${spec.tweaks.choose} mejoras.`)
      if (n > spec.tweaks.choose) err('weapon_tweaks_over', `${d.name}: solo ${spec.tweaks.choose} mejoras.`)
    }
    if (w.modId) {
      const mod = cat.mod(w.modId)
      if (!mod) err('mod_missing', `Mod desconocido: ${w.modId}`)
      else {
        const mav = availability(mod, p, cat); if (!mav.ok) err('mod_unlicensed', `${mod.name}: ${mav.reason}`, 'p. 30')
        if (m.noMods || d.no_mods) err('mod_forbidden', `${d.name} no admite mods.`)
        if (mod.allowed_types?.length && !mod.allowed_types.includes(d.type)) err('mod_type', `${mod.name} solo se aplica a: ${mod.allowed_types.join(', ')}.`)
        if (mod.restricted_sizes?.includes(d.mount)) err('mod_size', `${mod.name} no se aplica a armas ${d.mount}.`)
        if (hasTag(mod, 'tg_unique')) uniqueSeen.set(mod.id, (uniqueSeen.get(mod.id) ?? 0) + 1)
        spUsed += Number(mod.sp ?? 0)
      }
    }
  }
  for (const m of mounts) {
    if (m.type === 'Integrated') continue
    const sizes = mech.weapons.filter(w => w.mount === m.key).map(w => cat.weapon(w.id)?.mount).filter(Boolean)
    const msg = checkMountFit(m.type, sizes)
    if (msg) err('mount_fit', `Montaje ${m.type} (${m.key}): ${msg}.`, 'p. 32')
  }
  // sistemas
  let aiCount = 0
  for (const s of sysItems) {
    const d = cat.system(s.id); if (!d) { err('system_missing', `Sistema desconocido: ${s.id}`); continue }
    if (!s.integrated) {
      const av = availability(d, p, cat); if (!av.ok) err('system_unlicensed', `${d.name}: ${av.reason}`, 'p. 30')
      spUsed += Number(d.sp ?? 0)
      if (hasTag(d, 'tg_unique')) uniqueSeen.set(d.id, (uniqueSeen.get(d.id) ?? 0) + 1)
    }
    if (hasTag(d, 'tg_ai')) aiCount++
  }
  for (const [id, n] of uniqueSeen) if (n > 1) err('unique', `${cat.weapon(id)?.name ?? cat.system(id)?.name ?? cat.mod(id)?.name ?? id} tiene el tag Unique y está ${n} veces.`, 'p. 35')
  const aiCap = 1 + bonuses.filter(b => b.id === 'ai_cap' && !b.conditional).reduce((a, b) => a + (evalVal(b.val, ctx) ?? 0), 0)
  if (aiCount > aiCap) err('ai_cap', `Tiene ${aiCount} sistemas con el tag AI; el máximo es ${aiCap}.`)
  if (spUsed > stats.sp) err('sp_exceeded', `Usa ${spUsed} SP de ${stats.sp} disponibles.`, 'p. 35')
  // variantes de Enhanced Combat: excluyentes con el frame base
  if (frame._acquisition && p.mechs.some(m => m.frameId === frame.license_id)) err('variant_exclusive', `${frame.name} es excluyente con ${cat.frame(frame.license_id)?.name ?? frame.license_id}: el piloto no puede usar ambos.`, 'Enhanced Combat p. 76')

  const limited = [
    ...mech.weapons.map(w => ({ w, d: cat.weapon(w.id) })).filter(x => x.d && tagVal(x.d, 'tg_limited') !== undefined).map(({ w, d }: any) => {
      // usos tirados (Prototype Weapon): los del arma configurada; sin tirar todavía, 0
      const base = weaponConfigSpec(d)?.dice ? (w.config?.maxUses ?? 0) : Number(tagVal(d, 'tg_limited'))
      return { id: d.id, name: d.name, base, max: base + stats.limited_bonus }
    }),
    ...sysItems.map(s => cat.system(s.id)).filter(d => d && tagVal(d, 'tg_limited') !== undefined).map((d: any) => ({ id: d.id, name: d.name, base: Number(tagVal(d, 'tg_limited')), max: Number(tagVal(d, 'tg_limited')) + stats.limited_bonus }))
  ]
  return {
    mechId: mech.id, name: mech.name,
    frame: { id: frame.id, name: frame.name, source: frame.source, mechtype: frame.mechtype, variant: frame.variant ?? null, traits: frame.traits ?? [], core_system: frame.core_system },
    stats, breakdown, sp: { used: spUsed, total: stats.sp },
    mounts: mountView, integratedSystems: integratedSystems.map(x => ({ id: x.id, name: cat.system(x.id)?.name, source: x.source })),
    limited,
    conditionalBonuses: bonuses.filter(b => b.conditional).map(b => ({ id: b.id, val: b.val, source: b.source, raw: b.raw })),
    accuracyBonuses: bonuses.filter(b => b.accuracy !== undefined).map(b => ({ id: b.id, accuracy: b.accuracy, source: b.source })),
    issues
  }
}

// ---------------------------------------------------------------- validación completa
// ---------------------------------------------------------------- Bonds (KTB)
/**
 * Estado del bond. Fuentes: prerrequisitos impresos en cada poder (@massif/ktb-data, texto oficial) y, para la
 * cantidad de poderes por LL y el avance con XP, el comportamiento de COMP/CON (BondController): no se pudo
 * verificar con el libro de KTB, que no está en la biblioteca del proyecto. Por eso esas cuentas solo avisan.
 */
export function bondStatus(p: PilotData, cat: PcCatalog) {
  const b = p.bond; if (!b) return null
  const bond = cat.bond(b.bondId); if (!bond) return { bond: null } as any
  const find = (name: string, origin: string) => (cat.bond(origin)?.powers ?? []).find((x: any) => x.name === name)
  const own = b.powers.filter(x => x.origin === b.bondId)
  const ownCount = own.filter(x => !find(x.name, x.origin)?.master).length
  const hasVeteran = own.some(x => find(x.name, x.origin)?.veteran)
  const foreign = b.powers.filter(x => x.origin !== b.bondId)
  const ll = p.licenseLevel
  // COMP/CON: MinPowerSelections = 1 (LL<5), 3 (LL<10), 5; más powerSelections ganadas con XP; el poder veteran no cuenta.
  const byLevel = ll < 5 ? 1 : ll < 10 ? 3 : 5
  const expected = byLevel + b.powerSelections
  const counted = b.powers.filter(x => !find(x.name, x.origin)?.veteran).length
  /** Puede tomar este poder ahora; si no, por qué (texto del prerrequisito oficial). */
  const eligibility = (name: string, origin: string): { ok: boolean; why?: string } => {
    const pw = find(name, origin); if (!pw) return { ok: false, why: 'Poder desconocido.' }
    if (b.powers.some(x => x.name === name && x.origin === origin)) return { ok: false, why: 'Ya lo tiene.' }
    if (origin !== b.bondId) {
      if (pw.veteran || pw.master) return { ok: false, why: 'Los poderes veteran y master solo se toman del propio bond.' }
      if (ownCount < 2) return { ok: false, why: 'Hace falta tener dos o más poderes del propio bond (texto del poder veteran).' }
      if (foreign.length >= 2) return { ok: false, why: 'Solo se puede hacer dos veces (texto del poder veteran).' }
    }
    if (pw.master && !(ownCount >= 4 && hasVeteran)) return { ok: false, why: pw.prerequisite ?? 'Requisito del poder master.' }
    return { ok: true }
  }
  return { bond, ownCount, hasVeteran, foreignCount: foreign.length, expected, counted, eligibility }
}

function bondIssues(p: PilotData, cat: PcCatalog, add: (level: Issue['level'], code: string, message: string, page?: string, ref?: string) => void) {
  const b = p.bond; if (!b) return
  const st = bondStatus(p, cat)
  if (!st?.bond) { add('error', 'bond_missing', `Bond desconocido: ${b.bondId}.`); return }
  const name = st.bond.name
  const seen = new Set<string>()
  for (const x of b.powers) {
    const k = x.origin + '|' + x.name
    if (seen.has(k)) add('error', 'bond_power_dup', `${name}: el poder ${x.name} está repetido.`)
    seen.add(k)
    const src = cat.bond(x.origin)
    const pw = (src?.powers ?? []).find((y: any) => y.name === x.name)
    if (!pw) { add('error', 'bond_power_missing', `${name}: poder desconocido ${x.name}.`); continue }
    if (x.origin !== b.bondId && (pw.veteran || pw.master)) add('error', 'bond_power_foreign_special', `${pw.name}: los poderes veteran y master solo se toman del propio bond.`)
    if (pw.master && !(st.ownCount >= 4 && st.hasVeteran)) add('error', 'bond_master_req', `${pw.name}: ${pw.prerequisite}`, 'KTB (texto del poder)')
  }
  if (st.foreignCount > 0 && st.ownCount < 2) add('error', 'bond_foreign_req', 'Para tomar poderes de otro bond hace falta tener dos o más poderes del propio (texto del poder veteran).', 'KTB (texto del poder)')
  if (st.foreignCount > 2) add('error', 'bond_foreign_max', 'Los poderes de otros bonds se pueden tomar solo dos veces (texto del poder veteran).', 'KTB (texto del poder)')
  if (st.counted < st.expected) add('warning', 'bond_powers_left', `${name}: tiene ${st.counted} poderes; COMP/CON espera ${st.expected} para este LL y las selecciones ganadas (no verificado con el libro de KTB).`)
  else if (st.counted > st.expected) add('warning', 'bond_powers_over', `${name}: tiene ${st.counted} poderes; COMP/CON espera ${st.expected} (no verificado con el libro de KTB).`)
  if (b.answers.filter(x => x.trim()).length < (st.bond.questions ?? []).length) add('pending', 'bond_answers', `${name}: faltan respuestas a las preguntas del bond.`)
  if (!b.minorIdeal) add('pending', 'bond_minor_ideal', `${name}: elige un ideal menor.`)
  if (b.burdens.length > 3) add('warning', 'bond_burdens_max', 'COMP/CON admite hasta tres cargas (burdens).')
}

export function validatePilot(p: PilotData, cat: PcCatalog) {
  const issues: Issue[] = []
  const add = (level: Issue['level'], code: string, message: string, page?: string, ref?: string) => issues.push({ level, code, message, page, ref })
  if (p.licenseLevel < 0 || p.licenseLevel > MAX_LL) add('error', 'll_range', `El LL debe estar entre 0 y ${MAX_LL}.`, 'p. 18')
  const B = pilotBudgets(p, cat)
  const budget = (key: keyof typeof B, label: string, page: string) => {
    const b: any = B[key]
    if (b.used > b.total) add('error', `${key}_over`, `${label}: usas ${b.used} de ${b.total}.`, page)
    else if (b.used < b.total) add('pending', `${key}_left`, `${label}: quedan ${b.total - b.used} por asignar.`, page)
  }
  // triggers (skills)
  budget('triggers', 'Puntos de trigger', 'p. 19')
  const seenSkills = new Set<string>()
  for (const s of p.skills) {
    const key = s.custom ? `custom:${s.custom.name.toLowerCase()}` : s.id
    if (seenSkills.has(key)) add('error', 'skill_dup', `Trigger repetido: ${s.custom?.name ?? cat.skill(s.id)?.name ?? s.id}.`, 'p. 25')
    seenSkills.add(key)
    if (!s.custom && !cat.skill(s.id)) add('error', 'skill_missing', `Trigger desconocido: ${s.id}.`)
    if (s.rank < 1 || s.rank > 3) add('error', 'skill_rank', `${s.custom?.name ?? cat.skill(s.id)?.name ?? s.id}: los triggers van de +2 a +6.`, 'p. 19')
  }
  if (p.licenseLevel === 0 && p.skills.length !== 4 && B.triggers.used === B.triggers.total) add('warning', 'll0_triggers', 'En LL0 se eligen cuatro triggers a +2.', 'p. 18')
  // background
  if (!p.background) add('pending', 'background', 'Elige o escribe un background.', 'p. 20')
  // mech skills
  budget('mechSkills', 'Puntos de mech skills', 'p. 19')
  for (const [k, v] of Object.entries(p.mechSkills)) if (v < 0 || v > 6) add('error', 'mechskill_range', `${k.toUpperCase()} debe estar entre 0 y 6.`, 'p. 30')
  // talentos
  budget('talents', 'Rangos de talento', 'p. 19')
  for (const t of p.talents) {
    const d = cat.talent(t.id)
    if (!d) add('error', 'talent_missing', `Talento desconocido: ${t.id}.`)
    else if (t.rank < 1 || t.rank > Math.min(3, d.ranks?.length ?? 3)) add('error', 'talent_rank', `${d.name}: rango ${t.rank} fuera de 1–${Math.min(3, d.ranks?.length ?? 3)}.`, 'p. 34')
  }
  if (new Set(p.talents.map(t => t.id)).size !== p.talents.length) add('error', 'talent_dup', 'Hay talentos repetidos.')
  // licencias
  budget('licenses', 'Rangos de licencia', 'p. 19')
  for (const l of p.licenses) {
    if (!cat.license(l.id)) add('error', 'license_missing', `Licencia desconocida: ${l.id}.`)
    if (l.rank < 1 || l.rank > 3) add('error', 'license_rank', `${cat.license(l.id)?.name ?? l.id}: rango ${l.rank} fuera de I–III.`, 'p. 30')
  }
  if (new Set(p.licenses.map(l => l.id)).size !== p.licenses.length) add('error', 'license_dup', 'Hay licencias repetidas.')
  // core bonuses
  budget('coreBonuses', 'Core bonuses', 'p. 19')
  if (new Set(p.coreBonuses).size !== p.coreBonuses.length) add('error', 'cb_dup', 'No se puede elegir el mismo core bonus dos veces.', 'p. 34')
  const byMan = new Map<string, number>()
  for (const id of p.coreBonuses) {
    const c = cat.coreBonus(id); if (!c) { add('error', 'cb_missing', `Core bonus desconocido: ${id}.`); continue }
    if (c.source !== 'GMS') byMan.set(c.source, (byMan.get(c.source) ?? 0) + 1)
  }
  for (const [man, n] of byMan) {
    const ranks = p.licenses.filter(l => cat.manufacturerOfLicense(l.id) === man).reduce((a, l) => a + l.rank, 0)
    if (ranks < 3 * n) add('error', 'cb_requirement', `${n} core bonus de ${man} requieren ${3 * n} rangos de licencia de ${man} (tienes ${ranks}).`, 'p. 34')
  }
  // equipo de piloto
  for (const id of p.loadout.armor) { const g = cat.pilotGear(id); if (!g || g.type !== 'Armor') add('error', 'pilot_armor', `${g?.name ?? id} no es una armadura de piloto.`) }
  for (const w of p.loadout.weapons) {
    const g = cat.pilotGear(w.id); if (!g || g.type !== 'Weapon') { add('error', 'pilot_weapon', `${g?.name ?? w.id} no es un arma de piloto.`); continue }
    if (hasTag(g, 'tg_set_damage_type') && !w.damageType) add('pending', 'pilot_damage_type', `${g.name}: elige el tipo de daño al adquirirla.`, 'p. 108')
  }
  for (const id of p.loadout.gear) { const g = cat.pilotGear(id); if (!g || g.type !== 'Gear') add('error', 'pilot_gear', `${g?.name ?? id} no es equipo de piloto.`) }
  const lim = (key: 'pilotArmor' | 'pilotWeapons' | 'pilotGear', label: string) => { const b = B[key]; if (b.used > b.total) add('error', `${key}_over`, `${label}: ${b.used} de ${b.total} permitidos.`, 'p. 28') }
  lim('pilotArmor', 'Armadura de piloto'); lim('pilotWeapons', 'Armas de piloto'); lim('pilotGear', 'Equipo de piloto')
  // reservas
  for (const id of p.reserves) if (!cat.reserve(id)) add('error', 'reserve_missing', `Reserva desconocida: ${id}.`)
  bondIssues(p, cat, add)
  // mechas
  const mechs = p.mechs.map(m => deriveMech(p, m, cat))
  for (const m of mechs) for (const i of m.issues) issues.push({ ...i, message: `${m.name ?? 'Mecha'}: ${i.message}` })
  // loadouts guardados: se revisan igual, pero solo avisan (no están en uso hasta activarlos)
  for (const mech of p.mechs) for (const l of mech.loadouts ?? []) {
    const d = deriveMech(p, { ...mech, weapons: l.weapons, systems: l.systems, retrofitMount: l.retrofitMount, stabilizedMount: l.stabilizedMount, loadouts: undefined }, cat)
    for (const i of d.issues) if (i.level === 'error') issues.push({ ...i, level: 'warning', code: `loadout_${i.code}`, message: `${mech.name} · loadout «${l.name}»: ${i.message}` })
  }
  if (!p.mechs.length) add('pending', 'no_mech', 'El piloto todavía no tiene mechas.')
  const errors = issues.filter(i => i.level === 'error').length
  const bs = bondStatus(p, cat)
  const bond = bs?.bond ? {
    expected: bs.expected, counted: bs.counted, ownCount: bs.ownCount, hasVeteran: bs.hasVeteran, foreignCount: bs.foreignCount,
    /** Por poder ("bondId|nombre"): null si puede tomarlo, o el motivo. */
    eligibility: Object.fromEntries(cat.list('bond').flatMap(r => (r.data.powers ?? []).map((x: any) => { const e = bs.eligibility(x.name, r.id); return [r.id + '|' + x.name, e.ok ? null : e.why] })))
  } : null
  return { valid: errors === 0, complete: issues.every(i => i.level === 'warning'), issues, budgets: B, pilot: pilotStats(p, cat), mechs, bond }
}

/** Ítems que el piloto puede usar (para filtrar listas en la interfaz). La validación sigue siendo la fuente de verdad. */
export function availableItems(p: PilotData, cat: PcCatalog) {
  const out: Record<string, string[]> = {}
  for (const kind of ['frame', 'mech_weapon', 'mech_system', 'weapon_mod'] as const)
    out[kind] = cat.list(kind).filter(r => availability(r.data, p, cat).ok).map(r => r.id)
  return out
}
