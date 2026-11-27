import { createHash, randomUUID } from 'node:crypto'
import type { LancerCatalog } from './catalog'
import { evaluateEncounter, mergeConfig } from './difficulty'
import type { EncounterData, UnitInstance } from './types'
import combatDataTemplate from './combat-data.template.json' with { type: 'json' }

const STAT_MAP: Record<string, string> = { hp: 'hp', structure: 'structure', stress: 'stress', activations: 'activations', armor: 'armor', evade: 'evasion', evasion: 'evasion', edef: 'edef', speed: 'speed', heatcap: 'heatcap', sensor: 'sensorRange', save: 'saveTarget' }

/**
 * LCP de origen en formato COMP/CON. Solo se declara cuando el LcpId está verificado (el del Core NPCs coincide con
 * base64(SHA-1("Massif Press/Lancer CORE NPCs")) y con el ejemplo del usuario). El resto del contenido (PDF sin LCP)
 * viaja embebido en `data`, que COMP/CON usa cuando no tiene el ítem en su compendio.
 */
const BREWS: Record<string, any> = {
  core_rulebook: { LcpId: 'g5h+/y8Aw10EzSftJ+QUHzk/Fe0=', LcpName: 'Lancer CORE NPCs', LcpVersion: '1.0.5', Website: 'https://massif-press.itch.io/corebook-pdf', Status: 'MISSING', V3: false }
}
export const brewFor = (source: string): any => BREWS[source] ?? null

const strip = (o: any) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')))

export function deterministicUuid(key: string): string {
  const h = createHash('sha1').update(key).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}

const tagFor = (cls: any) => {
  const r = String(cls.role ?? '').toLowerCase()
  return r.includes('biological') ? 'Biological' : r.includes('vehicle') ? 'Vehicle' : 'Mech'
}

function featureIdsFor(cat: LancerCatalog, u: UnitInstance) {
  const out: { id: string; base: boolean; originId: string; source: string }[] = []
  const cls = cat.getClass(u.classId)
  const src = cat.getClassSource(u.classId) ?? ''
  for (const id of cls.base_features ?? []) out.push({ id, base: true, originId: u.classId, source: src })
  for (const id of (cls.optional_features ?? []).concat(cls.auxiliary_node_features ?? [])) if (u.optionalFeatureIds.includes(id)) out.push({ id, base: false, originId: u.classId, source: src })
  for (const tid of u.templateIds) {
    const t = cat.getTemplate(tid); if (!t) continue
    const tsrc = cat.getTemplateSource(tid) ?? ''
    for (const id of t.base_features ?? []) out.push({ id, base: true, originId: tid, source: tsrc })
    for (const id of t.optional_features ?? []) if (u.optionalFeatureIds.includes(id)) out.push({ id, base: false, originId: tid, source: tsrc })
  }
  return out
}

export function buildActor(u: UnitInstance, cat: LancerCatalog, now: number, asInstance = true) {
  const cls = cat.getClass(u.classId)
  const i = u.tier - 1, s = cls.stats
  const sizes: number[] = (s.size?.[i] ?? [1]).filter((x: any) => x !== null)
  const max: Record<string, number | number[]> = {
    activations: s.activations?.[i] ?? 1, size: sizes[0] ?? 1, sizes, structure: 1, hull: s.hull?.[i] ?? 0, agi: s.agility?.[i] ?? 0, sys: s.systems?.[i] ?? 0, eng: s.engineering?.[i] ?? 0,
    hp: s.hp?.[i] ?? 0, armor: s.armor?.[i] ?? 0, stress: 1, heat: 0, speed: s.speed?.[i] ?? 0, evasion: s.evade?.[i] ?? 0, edef: s.edef?.[i] ?? 0,
    sensorRange: s.sensor?.[i] ?? 0, saveTarget: s.save?.[i] ?? 0, overshield: 0, overcharge: 0, burn: 0, heatcap: s.heatcap?.[i] ?? 0, repairCapacity: 0,
    attackBonus: u.tier, techAttack: 0, limitedBonus: 0, saveBonus: 0, grapple: u.tier, ram: u.tier
  }
  const features = featureIdsFor(cat, u)
  const overrides: any[] = []
  for (const tid of u.templateIds) {
    const t = cat.getTemplate(tid); if (!t) continue
    for (const f of features.filter(f => f.originId === tid)) {
      const d = cat.getFeature(f.id)
      for (const [k, v] of Object.entries(d?.bonus ?? {})) { const m = STAT_MAP[k]; if (m && typeof v === 'number') (max as any)[m] += v }
      if (d?.override) overrides.push(d.override)
    }
  }
  for (const o of overrides) for (const [k, v] of Object.entries(o)) { const m = STAT_MAP[k]; if (m && typeof v === 'number') (max as any)[m] = Math.min((max as any)[m], v) }
  const cd: any = JSON.parse(JSON.stringify(combatDataTemplate))
  cd.stats = { stats: {}, max: { ...max }, current: { ...max, heatcap: 0 }, stat_version: 1, user_added_keys: [] }
  const variantKey = [u.classId, u.tier, ...[...u.templateIds].sort(), ...[...u.optionalFeatureIds].sort()].join('|')
  const brews = new Map<string, any>()
  for (const src of [cat.getClassSource(u.classId) ?? '', ...u.templateIds.map(t => cat.getTemplateSource(t) ?? '')]) { const b = brewFor(src); if (b) brews.set(b.LcpId, b) }
  const mkFeature = (f: typeof features[number]) => {
    const raw: any = strip(cat.getFeature(f.id))
    // daño por fórmula (sin valores fijos): COMP/CON muestra el texto de la fórmula
    if (Array.isArray(raw.damage)) raw.damage = raw.damage.map((d: any) => d.formula && Array.isArray(d.damage) && d.damage.every((x: any) => x == null) ? { type: d.type, damage: [d.formula, d.formula, d.formula] } : d)
    const brew = brewFor(f.source)
    return { id: f.id, instanceId: deterministicUuid(`${u.id}:${f.id}`), data: { ...raw, origin: f.originId, base: f.base, ...(brew ? { brew } : {}), isUsed: false } }
  }
  return {
    npcType: 'unit', id: u.id, is_instance: asInstance, instanceId: asInstance ? u.id : '', originId: deterministicUuid(variantKey), name: u.name, tag: tagFor(cls),
    note: '', description: '', gmDescription: '', combat_data: cd, config: null,
    save: { lastModified: now, deleteTime: 0, created: now, remote_code: '', remote_author: '', remote_collection: '' },
    cloud: { _ts: {} }, img: { portrait: '', cloud_portrait: '' },
    templates: u.templateIds.map(id => ({ id, data: strip(cat.getTemplate(id)) })).filter(t => t.data.id),
    features: features.filter(f => cat.getFeature(f.id)).map(mkFeature),
    class: { id: u.classId, data: strip(cls) }, tier: u.tier,
    narrative: { textItems: [], labels: [], relationships: [], clocks: [], tables: [] },
    folder: { folder: '', sortIndex: 0, folderIndex: -1 }, brews: [...brews.values()]
  }
}

export function exportEncounter(enc: EncounterData & { id: string }, cat: LancerCatalog, opts: { now?: number } = {}) {
  const now = opts.now ?? Date.now()
  const config = mergeConfig(enc.config)
  const data: EncounterData = { ...enc, config }
  const sit = cat.getSitrep(enc.sitrepId)
  const env = cat.getEnvironment(enc.environmentId)
  const counters = new Map<string, number>()
  const combatants = enc.units.map((u, idx) => {
    const n = (counters.get(u.classId) ?? 0) + 1; counters.set(u.classId, n)
    return {
      id: u.id, index: idx, type: 'unit', actor: buildActor(u, cat, now), side: u.side === 'ally' ? 'ally' : 'enemy', playerCount: 0,
      reinforcement: u.reinforcement, reinforcementTurn: 0, deployables: [], number: n, status: 'OPERATIONAL', pilotStatus: 'ACTIVE', mechStatus: 'OPERATIONAL'
    }
  })
  const metrics = evaluateEncounter(data, cat)
  return {
    itemType: 'Encounter', id: enc.id, name: enc.name, note: '', description: '', gmDescription: enc.gmNotes ?? '',
    sitrep: { id: sit?.id ?? enc.sitrepId ?? '', modified: false, name: sit?.name ?? '', description: sit?.summary ?? '', deployment: sit?.deployment ?? '', objective: sit?.victory_conditions ?? '', controlZone: '', extraction: '', conditions: [] },
    environment: { name: env?.name ?? '', modified: false, description: env?.special_rules ?? env?.description ?? '' },
    combatants,
    save: { lastModified: now, deleteTime: 0, created: now, remote_code: '', remote_author: '', remote_collection: '' },
    cloud: {}, img: { portrait: '', cloud_portrait: '' },
    narrative: { textItems: [], labels: [], relationships: [], clocks: [], tables: [] },
    folder: { folder: '', sortIndex: 0, folderIndex: -1 },
    vtt: {
      version: 1, rulesetId: 'lancer', licenseLevel: enc.licenseLevel, playerCount: enc.playerCount, balanceMode: config.mode, objectiveIds: enc.objectiveIds ?? [],
      sitrepId: enc.sitrepId ?? null, environmentId: enc.environmentId ?? null, sitrepMultiplierOverride: enc.sitrepMultiplierOverride ?? null, units: enc.units,
      difficulty: { config, combinedPercent: metrics.combinedPercent, classification: metrics.classification, individualExcess: metrics.individualExcess,
        activations: metrics.total.activations, stress: metrics.total.stress, power: metrics.total.power }
    }
  }
}

/** Exporta un NPC suelto como lo hace COMP/CON (Unit.Serialize sin envoltorio, no instanciado). */
export function exportUnit(u: UnitInstance, cat: LancerCatalog, now = Date.now()) { return buildActor(u, cat, now, false) }
