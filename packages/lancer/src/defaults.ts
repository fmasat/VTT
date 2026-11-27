import type { DifficultyConfig } from './types'

/** Valores iniciales. 1,5 activaciones y 2 Stress por PJ es norma comunitaria (no regla del Core). */
export const DEFAULT_CONFIG: DifficultyConfig = {
  mode: 'community',
  weights: { activations: 1, stress: 1 },
  community: { activationsPerPc: 1.5, stressPerPc: 2 },
  power: { perPcMin: 1.5, perPcMax: 2, target: 'mid' },
  sitrepMultiplier: 'max' // rangos tipo "hasta el doble" (Breach and Clear 1x-2x): por defecto el máximo
}

/** Límites superiores (%) de cada franja. Balanceado = 85–110%: una activación o un Stress de más no debería romper el índice. */
export const THRESHOLDS = { trivialMax: 60, easyMax: 85, balancedMax: 110, hardMax: 135 }

/** Reglas de templates/clases (texto oficial del LCP o del libro). Se muestran como avisos; el GM puede ignorarlas. */
export const TEMPLATE_CONFLICTS: { a: string; b: string; source: string }[] = [
  { a: 'npct_elite', b: 'npct_grunt', source: 'LCP Core: Elite (CAREER SOLDIER)' },
  { a: 'npct_elite', b: 'npct_ultra', source: 'LCP Core: Elite (CAREER SOLDIER)' },
  { a: 'npct_ultra', b: 'npct_grunt', source: 'LCP Core: Ultra (BEST OF THE BEST)' },
  { a: 'npct_grunt', b: 'npct_veteran', source: 'LCP Core: Grunt (RANK AND FILE)' }
]

/** Clases que no admiten ciertos templates (texto de la clase). */
export const CLASS_TEMPLATE_BANS: { classId: string; banned: string[] | 'all'; source: string }[] = [
  { classId: 'npcc_human', banned: 'all', source: 'LCP Core: Human no puede tomar templates' },
  { classId: 'npcc_squad', banned: ['npct_grunt', 'npct_veteran', 'npct_ultra'], source: 'LCP Core: Squad (RANK AND FILE)' },
  { classId: 'sirenssong_npcc_tempest', banned: 'all', source: "Siren's Song: Tempest (Centerpiece)" },
  { classId: 'encombat_npcc_legionnaires', banned: ['npct_grunt', 'npct_elite', 'npct_commander', 'npct_veteran', 'npct_ultra'], source: 'Enhanced Combat: Legionnaires (LEGION)' },
  { classId: 'ows_npcc_mbt', banned: ['npct_grunt'], source: 'OWS: MBT (Rolling Thunder)' },
  { classId: 'encombat_special_npcc_train', banned: 'all', source: 'Enhanced Combat: Train (Engine of Death)' }
]

/**
 * Ajustes de unidades especiales cuyo texto modifica activaciones/Structure/Stress fuera de los campos
 * estructurados del LCP. Fuente indicada en cada caso.
 */
export const CLASS_OVERRIDES: Record<string, { activations?: number; structureBonus?: number; stressBonus?: number; note: string }> = {
  encombat_special_npcc_train: { activations: 2, structureBonus: 3, stressBonus: 3, note: 'Enhanced Combat: Engine of Death (+3 Structure y Stress, dos turnos por ronda)' },
  encombat_special_npcc_behemoth: { activations: 2, structureBonus: 3, stressBonus: 3, note: 'Enhanced Combat: el Behemoth ya incluye el template Ultra (Reinforced +3, dos turnos)' }
}

export const ULTRA_TEMPLATE_ID = 'npct_ultra'
export const DEFAULT_TEMPLATE_POWER = 20 // decisión del usuario: templates sin power = 20
