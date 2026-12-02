export type Tier = 1 | 2 | 3
export type BalanceMode = 'community' | 'power'

export interface UnitInstance {
  id: string
  classId: string          // Blueprint (clase NPC)
  name: string
  /** Nombre del piloto del NPC (opcional; se muestra en la ficha). */
  pilotName?: string
  tier: Tier
  templateIds: string[]    // Variant = Blueprint + templates
  optionalFeatureIds: string[] // opcionales elegidos (de la clase y de los templates)
  reinforcement: boolean
  side: 'enemy' | 'ally'
  auto?: boolean           // agregado automáticamente por el Sitrep u objetivo secundario que lo exige
}

export interface DifficultyConfig {
  mode: BalanceMode
  weights: { activations: number; stress: number }
  community: { activationsPerPc: number; stressPerPc: number }
  power: { perPcMin: number; perPcMax: number; target: 'min' | 'mid' | 'max' }
  sitrepMultiplier: 'ignore' | 'min' | 'mid' | 'max'
}

export interface EncounterData {
  name: string
  licenseLevel: number
  playerCount: number
  sitrepId?: string
  environmentId?: string
  objectiveIds: string[]
  gmNotes: string
  /** Ajuste manual del multiplicador del Sitrep (0,5 a 2). Si falta, se usa el predeterminado del Sitrep. */
  sitrepMultiplierOverride?: number
  config: DifficultyConfig
  units: UnitInstance[]
}

export type Classification = 'trivial' | 'easy' | 'balanced' | 'hard' | 'lethal'

export interface MetricLine { current: number; recommended: number; percent: number }

export interface UnitDerived {
  unitId: string
  name: string
  activations: number
  structure: number
  stress: number
  power: number
  notes: string[]
}

export interface Metrics {
  mode: BalanceMode
  players: number
  licenseLevel: number
  recommendedTiers: Tier[]
  sitrep: { id?: string; multiplier: number; defaultMultiplier: number; deployedFraction: number; note?: string }
  /** Sumas brutas de hostiles y aliados (total, sin descontar). Los aliados restan del neto con la misma intensidad. */
  hostile: { activations: number; stress: number; power: number; structure: number }
  allied: { activations: number; stress: number; power: number; structure: number }
  total: { activations: MetricLine; stress: MetricLine; power: MetricLine & { recommendedMin: number; recommendedMax: number } }
  initial: { activations: MetricLine; stress: MetricLine; power: MetricLine }
  structureTotal: number
  combinedPercent: number          // D del modo activo
  classification: Classification
  individualExcess: { metric: string; percent: number }[]
  units: UnitDerived[]
  warnings: { code: string; message: string; source?: string }[]
  provenance: { activationsAndStress: string; power: string }
}
