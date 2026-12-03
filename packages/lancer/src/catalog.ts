import type { ContentRepository, ContentRecord } from '@vtt/core'
import { recommendedTiers } from './tiers'
import type { Tier } from './types'

export interface ClassFilter { q?: string; role?: string; source?: string; tier?: Tier; ll?: number; includeRestricted?: boolean }

export class LancerCatalog {
  private classes = new Map<string, ContentRecord>()
  private features = new Map<string, any>()
  private templates = new Map<string, ContentRecord>()
  private sitreps = new Map<string, ContentRecord>()
  private envs = new Map<string, ContentRecord>()
  private objectives = new Map<string, ContentRecord>()

  constructor(private repo: ContentRepository, private rulesetId = 'lancer') { this.reload() }

  reload() {
    const fill = (m: Map<string, ContentRecord>, kind: string) => { m.clear(); for (const r of this.repo.list(this.rulesetId, kind)) m.set(r.id, r) }
    fill(this.classes, 'npc_class'); fill(this.templates, 'npc_template'); fill(this.sitreps, 'sitrep')
    fill(this.envs, 'environment'); fill(this.objectives, 'objective')
    this.features.clear()
    for (const r of this.repo.list(this.rulesetId, 'npc_feature')) this.features.set(r.id, r.data)
  }

  getClass(id: string) { return this.classes.get(id)?.data }
  getClassSource(id: string) { return this.classes.get(id)?.source }
  getTemplate(id: string) { return this.templates.get(id)?.data }
  getTemplateSource(id: string) { return this.templates.get(id)?.source }
  getFeature(id: string) { return this.features.get(id) }
  getSitrep(id?: string) { return id ? this.sitreps.get(id)?.data : undefined }
  /** Acepta también el nombre (ids viejos como 'Extreme Cold' guardados antes de cargar los entornos del Core). */
  resolveEnvironmentId(id?: string) {
    if (!id) return undefined
    if (this.envs.has(id)) return id
    const n = id.toLowerCase()
    return [...this.envs.values()].find(r => r.name.toLowerCase() === n)?.id
  }
  getEnvironment(id?: string) { const k = this.resolveEnvironmentId(id); return k ? this.envs.get(k)?.data : undefined }
  listSitreps() { return [...this.sitreps.values()].map(r => ({ id: r.id, name: r.name, complexity: r.data.complexity, source: r.source, relatedNpcIds: r.data.related_npc_ids ?? [] })) }
  listEnvironments() { return [...this.envs.values()].map(r => ({ id: r.id, name: r.name, source: r.source, book: r.data?.source?.book ?? r.source, number: r.data?.number ?? null, page: r.data?.source?.printed_pages ?? null })) }
  listObjectives() { return [...this.objectives.values()].map(r => ({ id: r.id, name: r.name, source: r.source, relatedNpcIds: r.data.related_npc_ids ?? [] })) }
  getObjective(id: string) { return this.objectives.get(id)?.data }

  meta() {
    const roles = new Set<string>(), sources = new Set<string>()
    for (const r of this.classes.values()) { sources.add(r.source); String(r.data.role ?? '').replace(/[()]/g, '').split(/[\/ ]+/).forEach(x => x && roles.add(x.toLowerCase())) }
    return { classCount: this.classes.size, templateCount: this.templates.size, sitrepCount: this.sitreps.size, roles: [...roles].sort(), sources: [...sources].sort() }
  }

  summary(r: ContentRecord, tier: Tier = 1, ll?: number) {
    const c = r.data, s = c.stats, i = tier - 1
    return {
      id: r.id, name: c.name, role: c.role, source: r.source, power: c.power,
      tier, recommendedForLl: ll === undefined ? undefined : recommendedTiers(ll).includes(tier),
      hp: s.hp?.[i] ?? null, evade: s.evade?.[i], edef: s.edef?.[i], speed: s.speed?.[i], armor: s.armor?.[i],
      activations: s.activations?.[i] ?? 1, size: s.size?.[i], restricted: c.restricted_use?.type ?? null
    }
  }

  searchClasses(f: ClassFilter = {}) {
    const q = f.q?.trim().toLowerCase(), role = f.role?.toLowerCase()
    return [...this.classes.values()]
      .filter(r => (!q || r.name.toLowerCase().includes(q)) && (!role || String(r.data.role ?? '').toLowerCase().includes(role)) && (!f.source || r.source === f.source) && (f.includeRestricted || !r.data.restricted_use))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(r => this.summary(r, f.tier ?? 1, f.ll))
  }

  private resolve(ids: string[] = []) { return ids.map(id => this.features.get(id)).filter(Boolean) }

  classSheet(id: string, tier: Tier = 1) {
    const r = this.classes.get(id); if (!r) return undefined
    const c = r.data
    return {
      ...this.summary(r, tier),
      info: c.info, stats: c.stats, source_detail: c._source, resolutions: c._resolutions ?? [], notes: c._notes ?? [],
      restricted_use: c.restricted_use ?? null,
      baseFeatures: this.resolve(c.base_features), optionalFeatures: this.resolve(c.optional_features),
      auxiliaryNodeFeatures: this.resolve(c.auxiliary_node_features)
    }
  }

  listTemplates() {
    return [...this.templates.values()].map(r => ({ id: r.id, name: r.name, power: r.data.power, source: r.source, description: r.data.description }))
  }

  templateSheet(id: string) {
    const r = this.templates.get(id); if (!r) return undefined
    return { ...r.data, source: r.source, baseFeatures: this.resolve(r.data.base_features), optionalFeatures: this.resolve(r.data.optional_features) }
  }
}
