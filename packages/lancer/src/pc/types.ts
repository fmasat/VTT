/** Modelo de datos de PJ (piloto) y mechas del Ruleset Lancer. Independiente de la persistencia. */

export interface RankedRef { id: string; rank: number }
export interface SkillRef extends RankedRef { custom?: { name: string; description?: string } }
export interface MechSkills { hull: number; agi: number; sys: number; eng: number }

export interface PilotWeaponRef { id: string; damageType?: string }
export interface PilotLoadout { armor: string[]; weapons: PilotWeaponRef[]; gear: string[] }

export interface WeaponSlotRef {
  mount: string          // clave del montaje calculado (m0, m1, ia, iw…)
  slot: number           // 0 o 1
  id: string             // arma de mecha
  modId?: string         // mod de arma
  damageType?: string    // daño elegido (si el arma lo pide)
  lockMount?: string     // montaje adicional ocupado por un arma superpesada
}

export interface MechData {
  id: string
  name: string
  frameId: string
  notes: string
  /** Montaje reemplazado por Mount Retrofitting (core bonus GMS). */
  retrofitMount?: string
  /** Montaje elegido para Auto-Stabilizing Hardpoints (core bonus GMS). */
  stabilizedMount?: string
  weapons: WeaponSlotRef[]
  systems: string[]
}

export interface PilotData {
  name: string
  callsign: string
  playerName: string
  status: string
  licenseLevel: number
  background: string            // id del background o texto libre
  skills: SkillRef[]            // rank 1/2/3 = +2/+4/+6
  talents: RankedRef[]
  mechSkills: MechSkills
  licenses: RankedRef[]         // id = license_id del frame base
  coreBonuses: string[]
  reserves: string[]
  /** Equipo especial/exótico otorgado por el GM (no requiere licencia). */
  specialEquipment: string[]
  loadout: PilotLoadout
  appearance: string
  history: string
  notes: string
  mechs: MechData[]
  activeMechId?: string
}

export type IssueLevel = 'error' | 'pending' | 'warning'
export interface Issue { level: IssueLevel; code: string; message: string; ref?: string; page?: string }

export interface Budget { used: number; total: number; max?: number }
