import type { LancerCatalog } from './catalog'
import { CLASS_OVERRIDES, CLASS_TEMPLATE_BANS, DEFAULT_CONFIG, DEFAULT_TEMPLATE_POWER, TEMPLATE_CONFLICTS, THRESHOLDS, ULTRA_TEMPLATE_ID } from './defaults'
import { recommendedTiers } from './tiers'
import type { Classification, DifficultyConfig, EncounterData, MetricLine, Metrics, UnitDerived, UnitInstance } from './types'

export function classify(percent: number): Classification {
  if (percent < THRESHOLDS.trivialMax) return 'trivial'
  if (percent < THRESHOLDS.easyMax) return 'easy'
  if (percent <= THRESHOLDS.balancedMax) return 'balanced'
  if (percent <= THRESHOLDS.hardMax) return 'hard'
  return 'lethal'
}

const line = (current: number, recommended: number): MetricLine => ({
  current, recommended, percent: recommended > 0 ? (current / recommended) * 100 : 0
})

export function mergeConfig(c?: Partial<DifficultyConfig>): DifficultyConfig {
  return {
    ...DEFAULT_CONFIG, ...c,
    weights: { ...DEFAULT_CONFIG.weights, ...c?.weights },
    community: { ...DEFAULT_CONFIG.community, ...c?.community },
    power: { ...DEFAULT_CONFIG.power, ...c?.power }
  }
}

/** Activaciones, Structure, Stress y power de una unidad. Los bonus salen de los campos estructurados del LCP. */
export function deriveUnit(u: UnitInstance, cat: LancerCatalog, players: number): UnitDerived {
  const cls = cat.getClass(u.classId)
  const notes: string[] = []
  if (!cls) return { unitId: u.id, name: u.name, activations: 0, structure: 0, stress: 0, power: 0, notes: [`Clase desconocida: ${u.classId}`] }
  const i = u.tier - 1
  let activations = cls.stats?.activations?.[i] ?? 1
  let structure = 1, stress = 1
  let power = (typeof cls.power === 'number' ? cls.power : 100)
  const ov = CLASS_OVERRIDES[u.classId]
  if (ov) { if (ov.activations) activations = ov.activations; structure += ov.structureBonus ?? 0; stress += ov.stressBonus ?? 0; notes.push(ov.note) }
  const overrides: { structure?: number; stress?: number }[] = []
  for (const tid of u.templateIds) {
    const t = cat.getTemplate(tid)
    if (!t) { notes.push(`Template desconocido: ${tid}`); continue }
    power += typeof t.power === 'number' ? t.power : DEFAULT_TEMPLATE_POWER
    const ids = [...(t.base_features ?? []), ...(t.optional_features ?? []).filter((x: string) => u.optionalFeatureIds.includes(x))]
    for (const fid of ids) {
      const f = cat.getFeature(fid)
      if (f?.bonus) { structure += f.bonus.structure ?? 0; stress += f.bonus.stress ?? 0; activations += f.bonus.activations ?? 0 }
      if (f?.override) overrides.push(f.override)
    }
    if (tid === ULTRA_TEMPLATE_ID && players >= 5) { activations += 1; notes.push('Ultra: tercer turno si enfrenta 5 o más personajes hostiles (se toma la cantidad de jugadores)') }
  }
  if ((cls.base_features ?? []).includes('encombat_legion_legionnaires')) notes.push('LEGION: la unidad es una Unit de 4 Legionnaires que juega su turno junta; en combate se arman 4 personajes (potencia de la Unit completa: inferencia del proyecto)')
  if (u.templateIds.includes('dustgrave_npct_spec_ops')) notes.push('SPEC OPS: COORDINATED CARNAGE da un turno extra compartido entre todos los Spec Ops por ronda (no se suma a las activaciones de cada uno)')
  for (const o of overrides) { if (o.structure !== undefined) structure = Math.min(structure, o.structure); if (o.stress !== undefined) stress = Math.min(stress, o.stress) }
  return { unitId: u.id, name: u.name, activations, structure, stress, power: power / 100, notes }
}

function sitrepFactors(cat: LancerCatalog, enc: EncounterData) {
  const s = cat.getSitrep(enc.sitrepId)
  const out = { id: enc.sitrepId, multiplier: 1, defaultMultiplier: 1, deployedFraction: 1, note: undefined as string | undefined }
  if (!s) return out
  const f = s.enemy_forces ?? {}
  const m = f.size_multiplier_of_normal_encounter
  const mode = enc.config.sitrepMultiplier
  if (m && mode !== 'ignore') out.multiplier = mode === 'min' ? m.min : mode === 'max' ? m.max : (m.min + m.max) / 2
  else if (!m && f.special) { out.note = f.special; }
  if (typeof f.deployed_fraction === 'number') out.deployedFraction = f.deployed_fraction
  else if (typeof f.reserve_fraction === 'number') out.deployedFraction = 1 - f.reserve_fraction
  if (f.notes && !out.note) out.note = f.notes
  out.defaultMultiplier = out.multiplier
  if (typeof enc.sitrepMultiplierOverride === 'number' && Number.isFinite(enc.sitrepMultiplierOverride)) out.multiplier = Math.min(2, Math.max(0.5, enc.sitrepMultiplierOverride))
  return out
}

export function evaluateEncounter(input: Partial<EncounterData> & { units: UnitInstance[] }, cat: LancerCatalog): Metrics {
  const config = mergeConfig(input.config)
  const players = Math.max(1, Math.floor(input.playerCount ?? 4))
  const ll = input.licenseLevel ?? 0
  const enc: EncounterData = { name: input.name ?? '', licenseLevel: ll, playerCount: players, sitrepId: input.sitrepId, environmentId: input.environmentId, objectiveIds: input.objectiveIds ?? [], gmNotes: input.gmNotes ?? '', sitrepMultiplierOverride: input.sitrepMultiplierOverride, config, units: input.units }
  const sit = sitrepFactors(cat, enc)
  const hostiles = input.units.filter(u => u.side !== 'ally')
  const allies = input.units.filter(u => u.side === 'ally')
  const all = input.units
  const derived = all.map(u => deriveUnit(u, cat, players))
  const byId = new Map(derived.map(d => [d.unitId, d]))
  type K = 'activations' | 'stress' | 'power' | 'structure'
  const sum = (arr: UnitInstance[], k: K) => arr.reduce((a, u) => a + (byId.get(u.id)?.[k] ?? 0), 0)
  /** Carga neta: hostiles menos aliados (misma intensidad), sin bajar de 0. */
  const net = (k: K, hostile: UnitInstance[] = hostiles, ally: UnitInstance[] = allies) => Math.max(0, sum(hostile, k) - sum(ally, k))
  const initial = (arr: UnitInstance[]) => arr.filter(u => !u.reinforcement)

  const rec = {
    activations: config.community.activationsPerPc * players * sit.multiplier,
    stress: config.community.stressPerPc * players * sit.multiplier,
    powerMin: config.power.perPcMin * players * sit.multiplier,
    powerMax: config.power.perPcMax * players * sit.multiplier
  }
  const powerTarget = config.power.target === 'min' ? rec.powerMin : config.power.target === 'max' ? rec.powerMax : (rec.powerMin + rec.powerMax) / 2
  const f = sit.deployedFraction

  const total = {
    activations: line(net('activations'), rec.activations),
    stress: line(net('stress'), rec.stress),
    power: { ...line(net('power'), powerTarget), recommendedMin: rec.powerMin, recommendedMax: rec.powerMax }
  }
  const ini = {
    activations: line(net('activations', initial(hostiles), initial(allies)), rec.activations * f),
    stress: line(net('stress', initial(hostiles), initial(allies)), rec.stress * f),
    power: line(net('power', initial(hostiles), initial(allies)), powerTarget * f)
  }

  const { activations: wA, stress: wS } = config.weights
  const dCommunity = (wA + wS) > 0 ? (wA * total.activations.percent + wS * total.stress.percent) / (wA + wS) : 0
  const combined = config.mode === 'community' ? dCommunity : total.power.percent

  const excess: { metric: string; percent: number }[] = []
  for (const [k, m] of Object.entries({ activations: total.activations, stress: total.stress, power: total.power }))
    if (m.percent > THRESHOLDS.hardMax) excess.push({ metric: k, percent: m.percent })

  const warnings: Metrics['warnings'] = []
  const ok = recommendedTiers(ll)
  for (const u of all) {
    if (!ok.includes(u.tier)) warnings.push({ code: 'tier', message: `${u.name}: tier ${u.tier} fuera de lo recomendado para LL ${ll} (recomendado: ${ok.join(' o ')}).` })
    const c = cat.getClass(u.classId)
    if (c?.restricted_use) warnings.push({ code: 'restricted', message: `${u.name}: NPC específico de ${c.restricted_use.type === 'sitrep' ? 'un Sitrep' : 'un objetivo secundario'}; no usar fuera de él.` })
    const ban = CLASS_TEMPLATE_BANS.find(b => b.classId === u.classId)
    if (ban && u.templateIds.length) {
      const bad = ban.banned === 'all' ? u.templateIds : u.templateIds.filter(t => (ban.banned as string[]).includes(t))
      if (bad.length) warnings.push({ code: 'template-ban', message: `${u.name}: la clase no admite ${bad.join(', ')}.`, source: ban.source })
    }
    for (const c1 of TEMPLATE_CONFLICTS) if (u.templateIds.includes(c1.a) && u.templateIds.includes(c1.b)) warnings.push({ code: 'template-conflict', message: `${u.name}: ${c1.a} y ${c1.b} no se combinan.`, source: c1.source })
  }
  if (sit.note) warnings.push({ code: 'sitrep-note', message: `Sitrep: ${sit.note}` })

  return {
    mode: config.mode, players, licenseLevel: ll, recommendedTiers: ok,
    sitrep: sit, total, initial: ini, structureTotal: net('structure'),
    hostile: { activations: sum(hostiles, 'activations'), stress: sum(hostiles, 'stress'), power: sum(hostiles, 'power'), structure: sum(hostiles, 'structure') },
    allied: { activations: sum(allies, 'activations'), stress: sum(allies, 'stress'), power: sum(allies, 'power'), structure: sum(allies, 'structure') },
    combinedPercent: combined, classification: classify(combined), individualExcess: excess, units: derived, warnings,
    provenance: {
      activationsAndStress: 'comunitaria (1,5 activaciones y 2 Stress por PJ; configurable)',
      power: 'semioficial (campo power del LCP; 1,5 a 2 power por PJ)'
    }
  }
}
