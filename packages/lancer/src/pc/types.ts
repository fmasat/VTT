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
  /** Armas configurables (Prototype Weapon del Engineer y armas con usos variables). */
  config?: WeaponConfig
}
export interface WeaponConfig {
  /** Tipo de arma elegido (Prototype Weapon: al instalarla o en cada FULL REPAIR). */
  weaponType?: string
  /** Usos LIMITED tirados (1d6+2, 2d6…), antes del bonus de ENGINEERING. */
  maxUses?: number
  /** Mejoras elegidas (Prototype Weapon II y III: dos de optics, computer, shielding). */
  tweaks?: string[]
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
  /** Estado que dejó el último combate (se guarda al terminarlo; una FULL REPAIR lo borra, p. 82). */
  condition?: MechCondition
  /** Nombre del loadout activo (los campos de arriba). */
  loadoutName?: string
  /** Loadouts alternativos guardados (como en COMP/CON): se activan desde el Mech Roster. */
  loadouts?: MechLoadout[]
}
export interface MechLoadout { id: string; name: string; weapons: WeaponSlotRef[]; systems: string[]; retrofitMount?: string; stabilizedMount?: string }

/** Daño y desgaste persistentes del mecha entre combates de una misión. */
export interface MechCondition {
  hp: number; heat: number; structure: number; stress: number; repairs: number; burn: number
  cp: boolean; overchargeCount: number; destroyed: boolean
  /** Claves de armas (montaje:slot) y sistemas (sN) destruidos, y usos restantes de LIMITED. */
  destroyedItems: string[]; uses: Record<string, number>
  combatId?: string; updatedAt?: string
}

/** Reloj narrativo (formato Clock de COMP/CON). */
export interface ClockData { id: string; title: string; description: string; resolution: string; segments: number; progress: number; linear: boolean; gmOnly: boolean }

/** Bond de KTB. Mismos campos que BondController de COMP/CON; los poderes se guardan por nombre y bond de origen. */
export interface PilotBond {
  bondId: string
  xp: number
  stress: number
  maxStress: number
  /** Selecciones de poder ganadas además de las que da el License Level (COMP/CON: powerSelections). */
  powerSelections: number
  isBroken: boolean
  /** Respuestas a las preguntas del bond, en orden. */
  answers: string[]
  /** Ideal menor elegido (los ideales mayores del bond se aplican todos). */
  minorIdeal: string
  powers: { name: string; origin: string }[]
  burdens: ClockData[]
  clocks: ClockData[]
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
  /** HP del piloto tras el último combate (p. 49). */
  pilotCondition?: { hp: number; downAndOut: boolean; updatedAt?: string }
  appearance: string
  history: string
  notes: string
  mechs: MechData[]
  activeMechId?: string
  bond?: PilotBond
}

export type IssueLevel = 'error' | 'pending' | 'warning'
export interface Issue { level: IssueLevel; code: string; message: string; ref?: string; page?: string }

export interface Budget { used: number; total: number; max?: number }
