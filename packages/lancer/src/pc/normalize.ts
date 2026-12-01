import { randomUUID } from 'node:crypto'
import type { MechData, PilotData, WeaponSlotRef } from './types'

const str = (v: any, max = 20000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max)
const int = (v: any, lo: number, hi: number, d = lo) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d }
const ids = (v: any) => (Array.isArray(v) ? v.map((x: any) => str(x, 200)).filter(Boolean) : [])

export class InputError extends Error { statusCode = 400 }

export function emptyPilot(): PilotData {
  return {
    name: '', callsign: '', playerName: '', status: 'ACTIVE', licenseLevel: 0, background: '',
    skills: [], talents: [], mechSkills: { hull: 0, agi: 0, sys: 0, eng: 0 }, licenses: [], coreBonuses: [], reserves: [], specialEquipment: [],
    loadout: { armor: [], weapons: [], gear: [] }, appearance: '', history: '', notes: '', mechs: []
  }
}

function normWeapon(w: any): WeaponSlotRef | null {
  if (!w?.id || !w?.mount) return null
  return {
    mount: str(w.mount, 20), slot: int(w.slot, 0, 1), id: str(w.id, 200),
    ...(w.modId ? { modId: str(w.modId, 200) } : {}), ...(w.damageType ? { damageType: str(w.damageType, 40) } : {}), ...(w.lockMount ? { lockMount: str(w.lockMount, 20) } : {})
  }
}

export function normalizeMech(m: any): MechData {
  return {
    id: typeof m?.id === 'string' && m.id ? m.id.slice(0, 80) : randomUUID(),
    name: str(m?.name, 120).trim() || 'Mecha sin nombre', frameId: str(m?.frameId, 200) || 'mf_standard_pattern_i_everest', notes: str(m?.notes),
    ...(m?.retrofitMount ? { retrofitMount: str(m.retrofitMount, 20) } : {}), ...(m?.stabilizedMount ? { stabilizedMount: str(m.stabilizedMount, 20) } : {}),
    weapons: (Array.isArray(m?.weapons) ? m.weapons : []).map(normWeapon).filter(Boolean) as WeaponSlotRef[],
    systems: ids(m?.systems),
    ...(m?.condition && typeof m.condition === 'object' ? { condition: normCondition(m.condition) } : {})
  }
}
function normCondition(c: any) {
  const n = (v: any) => int(v, 0, 9999, 0)
  return {
    hp: n(c.hp), heat: n(c.heat), structure: n(c.structure), stress: n(c.stress), repairs: n(c.repairs), burn: n(c.burn),
    cp: !!c.cp, overchargeCount: n(c.overchargeCount), destroyed: !!c.destroyed,
    destroyedItems: ids(c.destroyedItems), uses: Object.fromEntries(Object.entries(c.uses ?? {}).slice(0, 60).map(([k, v]) => [str(k, 40), n(v)])),
    ...(c.combatId ? { combatId: str(c.combatId, 80) } : {}), ...(c.updatedAt ? { updatedAt: str(c.updatedAt, 40) } : {})
  }
}

/** Sanea la entrada de la API. No aplica reglas: eso lo hace validatePilot. Rechaza solo datos malformados. */
export function normalizePilot(b: any): PilotData {
  if (b == null || typeof b !== 'object') throw new InputError('Cuerpo inválido')
  const ll = Number(b.licenseLevel ?? 0)
  if (!Number.isFinite(ll) || ll < 0 || ll > 12) throw new InputError('licenseLevel debe estar entre 0 y 12')
  const ms = b.mechSkills ?? {}
  const p: PilotData = {
    name: str(b.name, 120).trim(), callsign: str(b.callsign, 120).trim(), playerName: str(b.playerName, 120).trim(), status: str(b.status, 20) || 'ACTIVE',
    licenseLevel: Math.floor(ll), background: str(b.background, 200),
    skills: (Array.isArray(b.skills) ? b.skills : []).filter((s: any) => s?.id || s?.custom?.name).map((s: any) => ({
      id: s.custom?.name ? `custom_${str(s.custom.name, 80).toLowerCase().replace(/[^a-z0-9]+/g, '_')}` : str(s.id, 200), rank: int(s.rank, 0, 9, 1),
      ...(s.custom?.name ? { custom: { name: str(s.custom.name, 80), description: str(s.custom.description, 2000) } } : {})
    })),
    talents: (Array.isArray(b.talents) ? b.talents : []).filter((t: any) => t?.id).map((t: any) => ({ id: str(t.id, 200), rank: int(t.rank, 0, 9, 1) })),
    mechSkills: { hull: int(ms.hull, -9, 99, 0), agi: int(ms.agi, -9, 99, 0), sys: int(ms.sys, -9, 99, 0), eng: int(ms.eng, -9, 99, 0) },
    licenses: (Array.isArray(b.licenses) ? b.licenses : []).filter((l: any) => l?.id).map((l: any) => ({ id: str(l.id, 200), rank: int(l.rank, 0, 9, 1) })),
    coreBonuses: ids(b.coreBonuses), reserves: ids(b.reserves), specialEquipment: ids(b.specialEquipment),
    loadout: {
      armor: ids(b.loadout?.armor), gear: ids(b.loadout?.gear),
      weapons: (Array.isArray(b.loadout?.weapons) ? b.loadout.weapons : []).filter((w: any) => w?.id).map((w: any) => ({ id: str(w.id, 200), ...(w.damageType ? { damageType: str(w.damageType, 40) } : {}) }))
    },
    appearance: str(b.appearance), history: str(b.history), notes: str(b.notes),
    mechs: (Array.isArray(b.mechs) ? b.mechs : []).slice(0, 30).map(normalizeMech),
    ...(b.pilotCondition && typeof b.pilotCondition === 'object' ? { pilotCondition: { hp: int(b.pilotCondition.hp, 0, 999, 0), downAndOut: !!b.pilotCondition.downAndOut, ...(b.pilotCondition.updatedAt ? { updatedAt: str(b.pilotCondition.updatedAt, 40) } : {}) } } : {})
  }
  if (b.activeMechId && p.mechs.some(m => m.id === b.activeMechId)) p.activeMechId = String(b.activeMechId)
  return p
}
