/**
 * Exportación de pilotos al formato "Save Pilot" de COMP/CON v3 y su importación inversa.
 * Formato verificado contra el código de COMP/CON 3.0.10 (classes/pilot/Pilot.ts y sus controladores,
 * classes/mech/** Serialize/Deserialize). El esquema (pilot.schema.json) se deriva del ejemplo del usuario.
 * La sección `vtt` es propia del proyecto (COMP/CON la ignora): LL, stats derivados, validación y el piloto completo.
 */
import { deterministicUuid } from '../export'
import type { PcCatalog } from './catalog'
import { computeMounts, validatePilot, type MountInfo } from './rules'
import { emptyPilot, normalizePilot } from './normalize'
import type { MechData, PilotData, WeaponSlotRef } from './types'

const strip = (o: any) => (o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_'))) : o)
type K = Parameters<PcCatalog['get']>[0]
/** Datos del ítem como los guarda COMP/CON (ItemData): sin campos internos y con `brew` si viene de un LCP. */
const itemData = (cat: PcCatalog, kind: K, id: string) => { const d = cat.get(kind, id); if (!d) return undefined; const b = cat.brew(kind, id); return b ? { ...strip(d), brew: b } : strip(d) }
const ZERO_STATS = () => {
  const s = { activations: 1, size: 1, sizes: [0.5, 1, 2, 3], structure: 0, hull: 0, agi: 0, sys: 0, eng: 0, hp: 0, armor: 0, stress: 0, heat: 0, speed: 0, evasion: 0, edef: 0, sensorRange: 0, saveTarget: 0, overshield: 0, overcharge: 0, burn: 0 }
  return { stats: {}, max: { ...s }, current: { ...s }, stat_version: 1, user_added_keys: [] }
}
const COMBAT_STATE = () => ({
  counters: { counter_data: [], custom_counters: [] }, statuses: [], customStatuses: [], resistances: [], isInSelfDestruct: false, reactorDestroyed: false, isDead: false,
  reactionsUsed: [], extraActionsUsed: {}, combatActions: { Protocol: true, Full: true, Quick1: true, Quick2: true, Overcharge: true, Reaction: true, InOvercharge: false },
  actionUses: {}, usedActions: [], cover: 'none', mounted: true, overwatch: false, braced: false, braceGranted: [], prepared: false, disengaged: false, boostBonus: 0,
  carrying: 'none', coreActive: false, corePower: true, aiControl: false, rechargeRolledRound: -1,
  combat_log: { encounterId: '', source: 'gm', seq: 0, events: [] }, round: 1, turn: 1, pending_checks: [], timed_effects: []
})
const itemState = (maxUses = 0) => ({ note: '', flavorName: '', flavorDescription: '', maxUses, currentUses: 0, destroyed: false, isUsed: false })

/** Ranuras COMP/CON de cada tipo de montaje: slots principales y "extra" (la Aux adicional del Flex). */
function ccSlots(type: string): { slots: string[]; extra: string[] } {
  switch (type) {
    case 'Main': return { slots: ['Main'], extra: [] }
    case 'Heavy': return { slots: ['Heavy'], extra: [] }
    case 'Aux/Aux': return { slots: ['Auxiliary', 'Auxiliary'], extra: [] }
    case 'Main/Aux': return { slots: ['Main', 'Auxiliary'], extra: [] }
    case 'Flex': return { slots: ['Flex'], extra: ['Auxiliary'] }
    case 'Aux': return { slots: ['Auxiliary'], extra: [] }
    default: return { slots: [type], extra: [] }
  }
}

export function exportPilot(pilotId: string, p: PilotData, cat: PcCatalog, now = Date.now(), created = now) {
  const uid = (k: string) => deterministicUuid(`${pilotId}:${k}`)
  const v = validatePilot(p, cat)
  const brews = new Map<string, any>()
  const use = (kind: K, id: string) => { const b = cat.brew(kind, id); if (b) brews.set(b.LcpId, b); return itemData(cat, kind, id) }
  const limitBonus = (mechId: string) => v.mechs.find((m: any) => m.mechId === mechId)?.stats?.limited_bonus ?? 0
  const limitedOf = (d: any, mechId: string) => { const t = (d?.tags ?? []).find((x: any) => x.id === 'tg_limited'); return t ? Number(t.val) + limitBonus(mechId) : 0 }

  // MechWeapon.Serialize
  const weaponObj = (w: Pick<WeaponSlotRef, 'id' | 'modId' | 'damageType' | 'config'>, mech: MechData, k: string) => {
    const d = cat.weapon(w.id); if (!d) return null
    return {
      id: d.id, instanceId: uid(`${mech.id}:${k}`), data: use('mech_weapon', d.id), note: '',
      mod: w.modId && cat.mod(w.modId) ? { id: w.modId, instanceId: uid(`${mech.id}:${k}:mod`), data: use('weapon_mod', w.modId), note: '' } : undefined,
      flavorName: '', flavorDescription: '', selectedProfile: 0, customDamageType: w.damageType || undefined, maxUseOverride: w.config?.maxUses ?? 0,
      maxUses: w.config?.maxUses != null ? w.config.maxUses + limitBonus(mech.id) : limitedOf(d, mech.id), currentUses: 0, destroyed: false, isUsed: false
    }
  }
  // EquippableMount.Serialize: Mount Retrofitting conserva mount_type y cambia las ranuras a Main + Auxiliary
  const mountObj = (m: MountInfo | null, type: string, mech: MechData, lockedKeys: Set<string>) => {
    const retro = !!m && m.source === 'Mount Retrofitting'
    const baseType = retro ? (cat.frame(mech.frameId)?.mounts?.[Number(m!.key.slice(1))] ?? type) : type
    const { slots, extra } = retro ? { slots: ['Main', 'Auxiliary'], extra: ccSlots(baseType).extra } : ccSlots(type)
    const ws = m ? mech.weapons.filter(w => w.mount === m.key) : []
    const at = (i: number) => { const w = ws.find(x => x.slot === i); return w ? weaponObj(w, mech, `${m!.key}:${i}`) : null }
    const bonus = [retro ? 'cb_mount_retrofitting' : null, m?.accuracy ? 'cb_auto_stabilizing_hardpoints' : null].filter(Boolean) as string[]
    return {
      mount_type: baseType, lock: m ? lockedKeys.has(m.key) : false,
      slots: slots.map((size, i) => ({ size, weapon: m ? at(i) : null })),
      extra: extra.map((size, i) => ({ size, weapon: m && !retro ? at(slots.length + i) : null })),
      bonus_effects: bonus.map(id => itemData(cat, 'core_bonus', id))
    }
  }
  // MechSystem.Serialize
  const systemObj = (id: string, k: string, mech: MechData) => { const d = cat.system(id); return d ? { id, instanceId: uid(`${mech.id}:${k}`), data: use('mech_system', id), note: '', flavorName: '', flavorDescription: '', maxUses: limitedOf(d, mech.id), currentUses: 0, destroyed: false, isUsed: false } : null }

  // Loadout.Serialize: el activo y los alternativos (cada uno con sus montajes calculados)
  const loadoutObj = (mech: MechData, lv: MechData, id: string, name: string) => {
    const frame = cat.frame(mech.frameId)
    const mounts = computeMounts(frame, p, lv, cat)
    const locked = new Set(lv.weapons.map(w => w.lockMount).filter(Boolean) as string[])
    const regular = mounts.filter(m => m.source === 'Frame' || m.source === 'Mount Retrofitting')
    const ia = mounts.find(m => m.key === 'ia') ?? null, iw = mounts.find(m => m.key === 'iw') ?? null
    const derived: any = v.mechs.find((x: any) => x.mechId === mech.id)
    return {
      id, name,
      systems: lv.systems.map((sid, i) => systemObj(sid, `sys:${i}`, lv)).filter(Boolean),
      integratedSystems: (derived?.integratedSystems ?? []).map((s: any, i: number) => systemObj(s.id, `isys:${i}`, lv)).filter(Boolean),
      mounts: regular.map(m => mountObj(m, m.type, lv, locked)),
      // IntegratedMount.Serialize: { weapon }
      integratedMounts: mounts.filter(m => m.type === 'Integrated').map(m => ({ weapon: weaponObj({ id: m.integratedId! }, lv, m.key) })).filter(x => x.weapon),
      improved_armament: mountObj(ia, 'Flex', lv, locked),
      integratedWeapon: mountObj(iw, 'Aux', lv, locked),
      superheavy_mounting: { mount_type: 'Superheavy', lock: false, slots: [{ size: 'Superheavy', weapon: null }], extra: [], bonus_effects: [] }
    }
  }

  const mechs = p.mechs.map(mech => {
    if (cat.frame(mech.frameId)) use('frame', mech.frameId)
    const alts = (mech.loadouts ?? []).map(l => loadoutObj(mech, { ...mech, id: `${mech.id}:${l.id}`, weapons: l.weapons, systems: l.systems, retrofitMount: l.retrofitMount, stabilizedMount: l.stabilizedMount }, l.id, l.name))
    return {
      id: mech.id, name: mech.name, notes: mech.notes, frame: mech.frameId, frameData: itemData(cat, 'frame', mech.frameId), img: { portrait: '', cloud_portrait: '' },
      loadouts: [loadoutObj(mech, mech, uid(`${mech.id}:loadout`), mech.loadoutName || 'Primary'), ...alts],
      active_loadout_index: 0, stats: ZERO_STATS(), ...COMBAT_STATE()
    }
  })

  // PilotEquipment.Serialize
  const gearObj = (id: string, type: string, i: number, damageType?: string) => {
    const d = cat.pilotGear(id); if (!d) return null
    return { id, instanceId: uid(`gear:${type}:${i}`), type, note: '', data: use('pilot_gear', id), flavorName: '', flavorDescription: '', customDamageType: damageType || undefined, maxUses: 0, currentUses: 0, destroyed: false, isUsed: false }
  }
  // Reserve.Serialize (formato plano; COMP/CON usa el compendio si conoce el id)
  const reserveObj = (id: string) => {
    const r = cat.reserve(id); if (!r) return null; use('reserve', id)
    const ec = r.text !== undefined // reservas de Enhanced Combat (sin LCP)
    return {
      id, type: ec ? 'Tactical' : r.type ?? 'Resources', name: r.name, label: r.label ?? r.name,
      description: ec ? [r.action_type ? `(${r.action_type})` : '', r.text, r.use_limit ? `Uso: ${r.use_limit}.` : ''].filter(Boolean).join(' ') : r.description ?? '',
      resource_name: '', resource_note: '', resource_cost: '', consumable: ec ? true : !!r.consumable, used: false,
      bonuses: r.bonuses ?? [], actions: r.actions ?? [], synergies: r.synergies ?? [], deployables: r.deployables ?? [], counters: r.counters ?? [],
      integrated: r.integrated ?? [], special_equipment: r.special_equipment ?? []
    }
  }
  const se = (kind: K) => p.specialEquipment.filter(id => cat.get(kind, id)).map(id => use(kind, id))
  const bg = cat.background(p.background)
  for (const t of p.talents) use('talent', t.id)
  for (const c of p.coreBonuses) use('core_bonus', c)
  return {
    EXPORT_TYPE: 'Save Pilot',
    data: {
      itemType: 'pilot', id: pilotId, is_instance: false, instanceId: '', originId: pilotId, le: false, level: p.licenseLevel,
      callsign: p.callsign, name: p.name, player_name: p.playerName, status: p.status, text_appearance: p.appearance, notes: p.notes, history: p.history,
      quirks: [], background: bg?.name ?? p.background, mechs,
      special_equipment: { PilotGear: se('pilot_gear'), Frames: se('frame'), MechWeapons: se('mech_weapon'), WeaponMods: se('weapon_mod'), MechSystems: se('mech_system') },
      sortIndex: 0, config: null, favorite_mech: p.activeMechId ?? '',
      save: { lastModified: now, deleteTime: 0, created, remote_code: '', remote_author: '', remote_collection: '' }, cloud: {},
      // PilotSkill.Serialize: los propios usan el nombre como id
      skills: p.skills.map(s => s.custom
        ? { id: s.custom.name, rank: s.rank, custom: true, custom_desc: s.custom.description ?? '', custom_detail: s.custom.description ?? '' }
        : { id: s.id, data: itemData(cat, 'skill', s.id), rank: s.rank }),
      talents: p.talents.map(t => ({ id: t.id, data: itemData(cat, 'talent', t.id), rank: t.rank })),
      mechSkills: [p.mechSkills.hull, p.mechSkills.agi, p.mechSkills.sys, p.mechSkills.eng],
      // CoreBonusController.Serialize: ItemData completo
      core_bonuses: p.coreBonuses.map(id => itemData(cat, 'core_bonus', id)).filter(Boolean),
      // PilotLicense.Serialize: id del frame + stub para cuando el LCP no está instalado
      licenses: p.licenses.map(l => { const f = cat.frame(l.id); return { id: l.id, rank: l.rank, stub: { id: l.id, name: f?.name ?? l.id, source: f?.source ?? '', frameName: f?.name ?? l.id, brew: cat.brew('frame', l.id) ?? undefined } } }),
      reserves: p.reserves.map(reserveObj).filter(Boolean),
      orgs: [],
      bond: exportBond(p, cat),
      img: { portrait: '', cloud_portrait: '' },
      loadouts: [{
        name: 'Loadout',
        armor: p.loadout.armor.map((id, i) => gearObj(id, 'PilotArmor', i)).filter(Boolean),
        weapons: p.loadout.weapons.map((w, i) => gearObj(w.id, 'PilotWeapon', i, w.damageType)).filter(Boolean),
        gear: p.loadout.gear.map((id, i) => gearObj(id, 'PilotGear', i)).filter(Boolean)
      }],
      active_index: 0, stats: ZERO_STATS(), ...COMBAT_STATE(), brews: [...brews.values()],
      vtt: {
        format: 'vtt-pilot/1', ruleset: 'lancer', licenseLevel: p.licenseLevel, pilot: p,
        derived: { pilot: v.pilot, budgets: v.budgets, mechs: v.mechs.map((m: any) => ({ mechId: m.mechId, stats: m.stats, sp: m.sp, limited: m.limited })) },
        validation: { valid: v.valid, complete: v.complete, issues: v.issues }
      }
    }
  }
}

const clockOut = (c: any) => ({ id: c.id, title: c.title, description: c.description, resolution: c.resolution, segments: c.segments, progress: c.progress, linear: c.linear, gm_only: c.gmOnly })
/** BondController.Serialize de COMP/CON. */
function exportBond(p: PilotData, cat: PcCatalog) {
  const b = p.bond
  if (!b) return { xp: 0, stress: 0, isBroken: false, burdens: [], bondPowers: [], powerSelections: 0, maxStress: 8, bondAnswers: ['', ''], minorIdeal: '', clocks: [], force: false }
  const data = cat.bond(b.bondId)
  const power = (x: { name: string; origin: string }) => { const pw = (cat.bond(x.origin)?.powers ?? []).find((y: any) => y.name === x.name); return pw ? { ...pw, veteran: !!pw.veteran, master: !!pw.master, origin: x.origin } : { name: x.name, description: '', frequency: '', veteran: false, master: false, origin: x.origin } }
  return {
    bondId: b.bondId, ...(data ? { data } : {}), xp: b.xp, stress: b.stress, isBroken: b.isBroken, burdens: b.burdens.map(clockOut), bondPowers: b.powers.map(power),
    powerSelections: b.powerSelections, maxStress: b.maxStress, bondAnswers: b.answers, minorIdeal: b.minorIdeal, clocks: b.clocks.map(clockOut), force: false
  }
}
function importBond(d: any) {
  if (!d?.bondId) return undefined
  return { bondId: d.bondId, xp: d.xp, stress: d.stress, maxStress: d.maxStress, powerSelections: d.powerSelections, isBroken: d.isBroken, answers: d.bondAnswers ?? [], minorIdeal: d.minorIdeal ?? '',
    powers: (d.bondPowers ?? []).map((x: any) => ({ name: x.name, origin: x.origin ?? d.bondId })), burdens: d.burdens ?? [], clocks: d.clocks ?? [] }
}

/**
 * Importa un piloto de COMP/CON (con o sin envoltorio EXPORT_TYPE). Si trae la sección `vtt`, la usa.
 * No importa pilotos en formato v2 (COMP/CON 2.x): ábrelos en COMP/CON 3 y vuelve a exportarlos.
 */
export function importPilot(json: any, cat: PcCatalog): PilotData {
  const d = json?.EXPORT_TYPE ? json.data : json
  if (json?.EXPORT_TYPE && json.EXPORT_TYPE !== 'Save Pilot') throw Object.assign(new Error(`No es una exportación de piloto (EXPORT_TYPE "${json.EXPORT_TYPE}")`), { statusCode: 400 })
  if (!d || typeof d !== 'object' || d.callsign === undefined) throw Object.assign(new Error('No es un piloto de COMP/CON'), { statusCode: 400 })
  if (d.itemType !== 'pilot') throw Object.assign(new Error('Piloto en formato COMP/CON v2: ábrelo en COMP/CON 3 y vuelve a exportarlo'), { statusCode: 400 })
  if (d.vtt?.pilot) return normalizePilot(d.vtt.pilot)
  const p = emptyPilot()
  p.name = d.name ?? ''; p.callsign = d.callsign ?? ''; p.playerName = d.player_name ?? ''; p.status = d.status ?? 'ACTIVE'
  p.licenseLevel = Number(d.level ?? 0); p.appearance = d.text_appearance ?? ''; p.history = typeof d.history === 'string' ? d.history : ''; p.notes = d.notes ?? ''
  const bg = cat.list('background').find(r => r.name.toLowerCase() === String(d.background ?? '').toLowerCase())
  p.background = bg?.id ?? d.background ?? ''
  p.skills = (d.skills ?? []).map((s: any) => s.custom ? { id: s.id, rank: s.rank, custom: { name: s.id, description: s.custom_desc || s.custom_detail || '' } } : { id: s.id, rank: s.rank })
  p.talents = (d.talents ?? []).map((t: any) => ({ id: t.id, rank: t.rank }))
  const [hull = 0, agi = 0, sys = 0, eng = 0] = d.mechSkills ?? []; p.mechSkills = { hull, agi, sys, eng }
  p.licenses = (d.licenses ?? []).map((l: any) => ({ id: l.id || l.stub?.id, rank: l.rank })).filter((l: any) => l.id)
  p.coreBonuses = (d.core_bonuses ?? []).filter(Boolean).map((c: any) => (typeof c === 'string' ? c : c.id))
  p.reserves = (d.reserves ?? []).map((r: any) => (typeof r === 'string' ? r : r.id)).filter((id: string) => cat.reserve(id))
  const lo = d.loadouts?.[d.active_index ?? 0] ?? d.loadouts?.[0] ?? d.loadout ?? {}
  p.loadout = {
    armor: (lo.armor ?? []).filter(Boolean).map((x: any) => x.id),
    weapons: (lo.weapons ?? []).filter(Boolean).map((x: any) => ({ id: x.id, ...(x.customDamageType ? { damageType: x.customDamageType } : {}) })),
    gear: (lo.gear ?? []).filter(Boolean).map((x: any) => x.id)
  }
  p.specialEquipment = Object.values(d.special_equipment ?? {}).flat().map((x: any) => x?.id).filter(Boolean)
  p.mechs = (d.mechs ?? []).map((m: any) => {
    /** Loadout de COMP/CON → armas y sistemas en nuestro formato. */
    const readLoadout = (l: any) => {
      const out: { weapons: WeaponSlotRef[]; systems: string[]; retrofitMount?: string; stabilizedMount?: string } = { weapons: [], systems: (l.systems ?? []).filter(Boolean).map((s: any) => s.id) }
      const lockedKeys: string[] = []
      const put = (mount: any, key: string) => {
        if (!mount) return
        if (mount.lock) lockedKeys.push(key)
        const ids = (mount.bonus_effects ?? []).map((b: any) => (typeof b === 'string' ? b : b?.id))
        if (ids.includes('cb_mount_retrofitting')) out.retrofitMount = key
        if (ids.includes('cb_auto_stabilizing_hardpoints')) out.stabilizedMount = key
        const all = [...(mount.slots ?? []), ...(mount.extra ?? [])]
        all.forEach((s: any, i: number) => {
          const w = s?.weapon; if (!w?.id) return
          out.weapons.push({ mount: key, slot: i, id: w.id, ...(w.mod?.id ? { modId: w.mod.id } : {}), ...(w.customDamageType ? { damageType: w.customDamageType } : {}), ...(w.maxUseOverride ? { config: { maxUses: Number(w.maxUseOverride) } } : {}) })
        })
      }
      ;(l.mounts ?? []).forEach((mt: any, i: number) => put(mt, `m${i}`))
      put(l.improved_armament, 'ia'); put(l.integratedWeapon, 'iw')
      // COMP/CON bloquea el montaje extra de una superpesada con `lock: true`
      const sh = out.weapons.find(w => cat.weapon(w.id)?.mount === 'Superheavy')
      if (sh && lockedKeys.length) sh.lockMount = lockedKeys.find(k => k !== sh.mount)
      return out
    }
    const all: any[] = m.loadouts?.length ? m.loadouts : [{}]
    const ai = Math.min(Math.max(0, Number(m.active_loadout_index ?? 0)), all.length - 1)
    const act = readLoadout(all[ai])
    const mech: MechData = { id: m.id, name: m.name ?? 'Mecha', frameId: m.frame, notes: m.notes ?? '', ...act, ...(all[ai].name ? { loadoutName: all[ai].name } : {}) }
    const alts = all.filter((_, i) => i !== ai).map((l, i) => ({ id: l.id || `l${i}`, name: l.name || `Loadout ${i + 2}`, ...readLoadout(l) }))
    if (alts.length) mech.loadouts = alts
    return mech
  })
  p.activeMechId = d.favorite_mech || undefined
  return normalizePilot({ ...p, bond: importBond(d.bond) })
}
