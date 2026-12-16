import type { ContentRecord, ContentRepository } from '@vtt/core'
import { brewFromManifest, type BrewInfo } from '../compcon'
import { weaponConfigSpec } from './weapon-config'

const KINDS = ['frame', 'mech_weapon', 'mech_system', 'weapon_mod', 'talent', 'core_bonus', 'skill', 'background', 'pilot_gear', 'reserve', 'tag', 'manufacturer', 'bond'] as const
type Kind = typeof KINDS[number]

export interface LicenseInfo {
  id: string; name: string; manufacturer: string; source: string
  ranks: Record<1 | 2 | 3, { kind: string; id: string; name: string }[]>
}

/** Catálogo de contenido de PJ: frames, armas, sistemas, mods, talentos, core bonuses, etc. */
export class PcCatalog {
  private maps = new Map<Kind, Map<string, ContentRecord>>()
  private licenseIndex = new Map<string, LicenseInfo>()
  /** Arma integrada (core system del frame) → id del frame que la trae. */
  private integratedIndex = new Map<string, string>()
  private rulesData: any = {}
  private pages: Record<string, { page: string; where: string }> = {}

  constructor(private repo: ContentRepository, private rulesetId = 'lancer') { this.reload() }

  reload() {
    for (const k of KINDS) {
      const m = new Map<string, ContentRecord>()
      for (const r of this.repo.list(this.rulesetId, k)) m.set(r.id, r)
      this.maps.set(k, m)
    }
    this.rulesData = this.repo.get(this.rulesetId, 'pc_rules', 'core')?.data ?? {}
    this.pages = this.repo.get(this.rulesetId, 'page_refs', 'pages')?.data?.pages ?? {}
    this.buildLicenses()
  }

  private buildLicenses() {
    this.licenseIndex.clear()
    const frames = this.maps.get('frame')!
    this.integratedIndex.clear()
    for (const r of frames.values()) for (const id of r.data?.core_system?.integrated ?? []) this.integratedIndex.set(id, r.id)
    for (const r of frames.values()) {
      const f = r.data
      if (f.license_level === 0 || f.id !== f.license_id) continue // GMS y variantes no son licencias propias
      this.licenseIndex.set(f.id, { id: f.id, name: f.name, manufacturer: f.source, source: r.source, ranks: { 1: [], 2: [], 3: [] } })
    }
    const add = (kind: Kind, d: any) => {
      const lic = this.licenseIndex.get(d.license_id); const lvl = Number(d.license_level)
      if (lic && (lvl === 1 || lvl === 2 || lvl === 3)) lic.ranks[lvl as 1 | 2 | 3].push({ kind, id: d.id, name: d.name })
    }
    for (const k of ['frame', 'mech_weapon', 'mech_system', 'weapon_mod'] as Kind[]) for (const r of this.maps.get(k)!.values()) add(k, r.data)
  }

  rules() { return this.rulesData }
  /** Frame cuyo core system integra esta arma (no se monta aparte), o null. */
  integratedIn(weaponId: string) { return this.integratedIndex.get(weaponId) ?? null }
  /** Página impresa del Core Rulebook (solo contenido del Core, verificado con el PDF). */
  page(kind: Kind, id: string) { return this.pages[`${kind}/${id}`] ?? null }
  /** Información de LCP (formato COMP/CON) del paquete de donde viene un ítem; null si es del Core o no viene de un LCP. */
  brew(kind: Kind, id: string): BrewInfo | null {
    const src = this.source(kind, id); if (!src) return null
    return brewFromManifest(this.repo.get(this.rulesetId, 'pack_manifest', src)?.data)
  }
  get(kind: Kind, id: string) { return this.maps.get(kind)?.get(id)?.data }
  source(kind: Kind, id: string) { return this.maps.get(kind)?.get(id)?.source }
  list(kind: Kind) { return [...(this.maps.get(kind)?.values() ?? [])].sort((a, b) => a.name.localeCompare(b.name)) }
  frame(id: string) { return this.get('frame', id) }
  weapon(id: string) { return this.get('mech_weapon', id) }
  system(id: string) { return this.get('mech_system', id) }
  mod(id: string) { return this.get('weapon_mod', id) }
  talent(id: string) { return this.get('talent', id) }
  coreBonus(id: string) { return this.get('core_bonus', id) }
  skill(id: string) { return this.get('skill', id) }
  background(id: string) { return this.get('background', id) }
  pilotGear(id: string) { return this.get('pilot_gear', id) }
  reserve(id: string) { return this.get('reserve', id) }
  tag(id: string) { return this.get('tag', id) }
  bond(id: string) { return this.get('bond', id) }
  license(id: string) { return this.licenseIndex.get(id) }
  licenses() { return [...this.licenseIndex.values()].sort((a, b) => a.manufacturer.localeCompare(b.manufacturer) || a.name.localeCompare(b.name)) }
  /** Fabricante de una licencia (el del frame base). */
  manufacturerOfLicense(id: string) { return this.licenseIndex.get(id)?.manufacturer ?? this.frame(id)?.source }

  private tagText(t: any): string {
    const n = this.tag(t.id)?.name ?? String(t.id).replace(/^tg_/, '').replace(/_/g, ' ')
    return n.includes('{VAL}') ? n.replace(/\{VAL\}/g, t.val ?? 'X') : t.val != null ? `${n} ${t.val}` : n
  }
  /** Descripción abreviada para listas desplegables: "Ar1, Hp+3, EDef 8, Ev8, S4" o "Range 10, 1d6 Kinetic, Reliable 2". */
  brief(kind: Kind, d: any): string | null {
    const cap = (x: any) => String(x).replace(/^./, c => c.toUpperCase())
    if (kind === 'pilot_gear' && d.type === 'Armor') {
      const b = (id: string) => (d.bonuses ?? []).find((x: any) => x.id === id)
      const abs = (id: string, label: string, sep = '') => { const x = b(id); return x ? `${label}${sep}${x.replace || id === 'pilot_armor' ? x.val : (x.val >= 0 ? '+' : '') + x.val}` : null }
      const hp = b('pilot_hp')
      return [abs('pilot_armor', 'Ar'), hp ? `Hp${hp.val >= 0 ? '+' : ''}${hp.val}` : null, abs('pilot_edef', 'EDef', ' '), abs('pilot_evasion', 'Ev'), abs('pilot_speed', 'S')].filter(Boolean).join(', ') || null
    }
    if (kind === 'pilot_gear' || kind === 'mech_weapon') {
      const src = kind === 'mech_weapon' && !d.damage && !d.range && d.profiles?.length ? d.profiles[0] : d
      const hidden = new Set(['tg_pilot_weapon', 'tg_set_damage_type', 'tg_personal_armor', 'tg_gear'])
      const parts = [...(src.range ?? []).map((r: any) => `${r.type} ${r.val}`), ...(src.damage ?? []).map((x: any) => `${x.val} ${cap(x.type)}`),
        ...((src.tags ?? d.tags ?? []) as any[]).filter(t => !hidden.has(t.id)).map(t => this.tagText(t))]
      if (kind === 'mech_weapon' && src !== d && d.profiles.length > 1) parts.push(`+${d.profiles.length - 1} perfil${d.profiles.length > 2 ? 'es' : ''}`)
      return parts.join(', ') || null
    }
    return null
  }

  /** Resumen de cualquier ítem para listas de la interfaz. */
  summary(kind: Kind, r: ContentRecord) {
    const d = r.data
    const base = { id: r.id, name: d.name ?? r.name, kind, source: r.source, manufacturer: d.source ?? null, license: d.license ?? null, license_id: d.license_id ?? null, license_level: d.license_level ?? null }
    switch (kind) {
      case 'frame': return { ...base, mechtype: d.mechtype ?? [], mounts: d.mounts ?? [], variant: d.variant ?? null, stats: d.stats }
      case 'mech_weapon': return { ...base, config: weaponConfigSpec(d), brief: this.brief(kind, d), mount: d.mount, type: d.type, sp: d.sp ?? 0, tags: d.tags ?? d.profiles?.[0]?.tags ?? [], talent_id: d.talent_id ?? null, talent_rank: d.talent_rank ?? null }
      case 'mech_system': return { ...base, type: d.type ?? null, sp: d.sp ?? 0, tags: d.tags ?? [], talent_id: d.talent_id ?? null, talent_rank: d.talent_rank ?? null }
      case 'weapon_mod': return { ...base, sp: d.sp ?? 0, allowed_types: d.allowed_types ?? null, restricted_sizes: d.restricted_sizes ?? null, tags: d.tags ?? [] }
      case 'talent': return { ...base, terse: d.terse, ranks: (d.ranks ?? []).map((x: any) => x.name) }
      case 'core_bonus': return { ...base, effect: d.effect }
      case 'skill': return { ...base, family: d.family, description: d.description }
      case 'background': return { ...base, skills: d.skills ?? [] }
      case 'pilot_gear': return { ...base, brief: this.brief(kind, d), type: d.type, tags: d.tags ?? [] }
      case 'bond': return { ...base, manufacturer: null, powers: (d.powers ?? []).map((x: any) => ({ name: x.name, veteran: !!x.veteran, master: !!x.master, frequency: x.frequency ?? null })), questions: (d.questions ?? []).length }
      case 'reserve': return { ...base, type: d.type ?? d.action_type ?? null, label: d.label ?? null }
      default: return base
    }
  }
  listSummaries(kind: Kind) { return this.list(kind).map(r => this.summary(kind, r)) }
  counts() { return Object.fromEntries(KINDS.map(k => [k, this.maps.get(k)?.size ?? 0])) }
}
