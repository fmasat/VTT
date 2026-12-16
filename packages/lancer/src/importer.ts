import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { ContentRecord } from '@vtt/core'
import { BUILTIN_RECORDS } from './builtins'

const RULESET = 'lancer'
type Extractor = (json: any) => any[]
const arr = (key: string): Extractor => j => (Array.isArray(j) ? j : j?.[key] ?? [])
const FILES: Record<string, { kind: string; items: Extractor }> = {
  // Fase 1: encuentros
  'npc_classes.json': { kind: 'npc_class', items: j => j },
  'npc_features.json': { kind: 'npc_feature', items: j => j },
  'npc_templates.json': { kind: 'npc_template', items: j => j },
  'sitreps.json': { kind: 'sitrep', items: arr('sitreps') },
  'bonus_objectives.json': { kind: 'objective', items: arr('objectives') },
  'environmental_effects.json': { kind: 'environment', items: arr('effects') },
  'liquids.json': { kind: 'liquid', items: arr('liquids') },
  // Fase 2: creación de PJ (formato LCP / COMP-CON) + Enhanced Combat secciones 8 y 9
  'reserves.json': { kind: 'reserve', items: arr('reserves') },
  'variant_frames.json': { kind: 'variant_frame', items: arr('frames') },
  'frames.json': { kind: 'frame', items: arr('frames') },
  'weapons.json': { kind: 'mech_weapon', items: arr('weapons') },
  'systems.json': { kind: 'mech_system', items: arr('systems') },
  'mods.json': { kind: 'weapon_mod', items: arr('mods') },
  'talents.json': { kind: 'talent', items: arr('talents') },
  'core_bonuses.json': { kind: 'core_bonus', items: arr('core_bonuses') },
  'skills.json': { kind: 'skill', items: arr('skills') },
  'backgrounds.json': { kind: 'background', items: arr('backgrounds') },
  'pilot_gear.json': { kind: 'pilot_gear', items: arr('pilot_gear') },
  'tags.json': { kind: 'tag', items: arr('tags') },
  'manufacturers.json': { kind: 'manufacturer', items: arr('manufacturers') },
  'bonds.json': { kind: 'bond', items: arr('bonds') },
  'page_refs.json': { kind: 'page_refs', items: j => [{ id: 'pages', name: 'Páginas del manual', ...j }] },
  'rules.json': { kind: 'pc_rules', items: j => [{ id: 'core', name: 'Reglas base de creación', ...j }] }
}

function* walk(dir: string): Generator<string> {
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) { if (f !== 'i18n') yield* walk(p) } // i18n/: traducciones, no contenido
    else if (f in FILES || f === '_manifest.json') yield p
  }
}

/** Frames base de los frames variantes de Enhanced Combat (sección 9). */
const VARIANT_BASE: Record<string, string> = { "Kidd": 'mf_kidd', "Death's Head": 'mf_deaths_head', "Saladin": 'mf_saladin', "Kobold": 'mf_kobold' }
const STAT_KEYS: Record<string, string> = {
  'Size': 'size', 'Save Target': 'save', 'Armor': 'armor', 'Sensors': 'sensor_range', 'HP': 'hp', 'E-Defense': 'edef',
  'Repair Cap': 'repcap', 'Tech Attack': 'tech_attack', 'SP': 'sp', 'Evasion': 'evasion', 'Speed': 'speed', 'Heat Cap': 'heatcap'
}

/** Convierte un frame variante de Enhanced Combat al formato de frame del LCP para el Mech Roster. */
export function variantToFrame(v: any) {
  const base = VARIANT_BASE[v.base_frame]
  const stats: any = { structure: 4, stress: 4 }
  for (const [k, val] of Object.entries(v.core_stats ?? {})) if (STAT_KEYS[k]) stats[STAT_KEYS[k]] = val
  const entries = v.core_system?.entries ?? []
  const active = entries.find((e: any) => /Active/i.test(e.type_line ?? '')) ?? entries[entries.length - 1]
  const passive = entries.filter((e: any) => e !== active)
  return {
    id: v.id, name: v.name, source: v.manufacturer, license_id: base, license_level: 2, variant: v.base_frame,
    mechtype: String(v.role ?? '').split('/').map((s: string) => s.trim()).filter(Boolean),
    mounts: v.mounts ?? [], stats,
    traits: (v.traits ?? []).map((t: any) => ({ name: t.name, description: t.text })),
    core_system: {
      name: v.core_system?.name,
      passive_name: passive.map((e: any) => e.name).filter(Boolean).join(' / ') || undefined,
      passive_effect: passive.map((e: any) => [e.name, e.type_line, e.text].filter(Boolean).join(' — ')).join('<br>') || undefined,
      active_name: active?.name ?? v.core_system?.name, active_effect: active?.text ?? '',
      activation: /Protocol/i.test(active?.type_line ?? '') ? 'Protocol' : /Quick/i.test(active?.type_line ?? '') ? 'Quick' : /Full/i.test(active?.type_line ?? '') ? 'Full' : undefined,
      // EFFICIENT (Enhanced Combat, sección 9): "At the end of any scene in which this system is used, you regain 1 CP."
      ...(/Efficient/i.test(active?.type_line ?? '') ? { efficient: true } : {})
    },
    description: v.flavor ?? '',
    ...(v.drone_weapons ? { _drone_weapons: v.drone_weapons } : {}),
    _source: v.source, _acquisition: 'Alternativa excluyente al frame base al rango II de su licencia (Enhanced Combat, sección 9).',
    _notes: v._notes ?? []
  }
}

/** Lee la carpeta del dataset y devuelve registros de contenido. Falla si hay ids duplicados. */
export function loadDataset(dir: string): ContentRecord[] {
  const out: ContentRecord[] = []
  const seen = new Map<string, string>()
  const push = (kind: string, item: any, source: string) => {
    const key = `${kind}:${item.id}`
    if (seen.has(key)) throw new Error(`Id duplicado ${key} (${seen.get(key)} y ${source})`)
    seen.set(key, source)
    out.push({ rulesetId: RULESET, kind, id: item.id, name: item.name ?? item.id, source, data: item })
  }
  for (const file of walk(dir)) {
    const fname = file.split(/[\\/]/).pop()!
    const source = relative(dir, join(file, '..')).replace(/\\/g, '/')
    const json = JSON.parse(readFileSync(file, 'utf8'))
    // Manifiesto de paquete (LCP): nombre, autor y versión permiten calcular el LcpId de COMP/CON.
    if (fname === '_manifest.json') { push('pack_manifest', { ...json, id: source }, source); continue }
    const spec = FILES[fname]
    for (const item of spec.items(json)) {
      if (!item?.id) continue
      push(spec.kind, item, source)
      if (spec.kind === 'variant_frame') push('frame', variantToFrame(item), source)
    }
  }
  for (const b of BUILTIN_RECORDS) out.push(b)
  return out
}

/**
 * Traducciones del contenido (data/lancer/i18n/<lang>/**.json): cada archivo es { "texto original": "traducción" }
 * más claves "_meta" que se ignoran. Devuelve las tablas para `buildTranslationMap` del Core.
 */
export function loadTranslations(dataDir: string, lang: string): Record<string, string>[] {
  const root = join(dataDir, 'i18n', lang), out: Record<string, string>[] = []
  const rec = (d: string) => {
    let names: string[] = []; try { names = readdirSync(d).sort() } catch { return }
    for (const f of names) { const p = join(d, f); if (statSync(p).isDirectory()) rec(p); else if (f.endsWith('.json')) out.push(JSON.parse(readFileSync(p, 'utf8'))) }
  }
  rec(root)
  return out
}
