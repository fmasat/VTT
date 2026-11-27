/**
 * Importación de encuentros y NPC de COMP/CON 3 al Encounter Builder.
 * Formato según el código de COMP/CON 3.0.10: Encounter.Serialize (itemType "Encounter", combatants[].actor),
 * Unit.Serialize (npcType "unit", class {id,data}, templates [{id,data}], features [{id,instanceId,data}], tier),
 * y colecciones ({ type: "...collection", data: [...] }).
 * Si el archivo trae la sección `vtt` (exportado por este VTT), se recupera el encuentro sin pérdida.
 */
import { randomUUID } from 'node:crypto'
import type { LancerCatalog } from './catalog'
import { DEFAULT_CONFIG } from './defaults'
import { mergeConfig } from './difficulty'
import type { EncounterData, Tier, UnitInstance } from './types'

export interface ImportWarning { code: string; message: string }
const fail = (message: string) => Object.assign(new Error(message), { statusCode: 400 })

/** Desenvuelve EXPORT_TYPE y colecciones. */
function items(json: any): any[] {
  if (json == null || typeof json !== 'object') throw fail('El archivo no contiene un objeto JSON')
  const d = json.EXPORT_TYPE ? json.data : json
  if (Array.isArray(d)) return d
  if (typeof d?.type === 'string' && d.type.includes('collection') && Array.isArray(d.data)) return d.data
  return [d]
}
const isV2Encounter = (d: any) => !d?.itemType && Array.isArray(d?.npcs)
const isV2Npc = (d: any) => !d?.npcType && (d?.cc_ver !== undefined || (typeof d?.class === 'string' && d?.items !== undefined))

/** Convierte un NPC (Unit) de COMP/CON en una unidad del Encounter Builder. */
export function unitFromCompcon(actor: any, cat: LancerCatalog, o: { id?: string; side?: string; reinforcement?: boolean } = {}): { unit?: UnitInstance; warnings: ImportWarning[] } {
  const warnings: ImportWarning[] = []
  if (actor?.npcType && actor.npcType !== 'unit') return { warnings: [{ code: 'npc_type', message: `${actor.name || 'NPC'}: tipo "${actor.npcType}" (doodad/eidolon) no se modela en el Encounter Builder; se omitió.` }] }
  const classId = typeof actor?.class === 'string' ? actor.class : actor?.class?.id
  const cls = classId ? cat.getClass(classId) : undefined
  if (!cls) return { warnings: [{ code: 'class_missing', message: `${actor?.name || classId || 'NPC'}: la clase "${actor?.class?.data?.name ?? classId ?? '?'}" no está en el dataset del VTT; se omitió.` }] }
  const tier = ([1, 2, 3].includes(Number(actor.tier)) ? Number(actor.tier) : 1) as Tier
  const templateIds: string[] = []
  for (const t of actor.templates ?? []) {
    const id = typeof t === 'string' ? t : t?.id
    if (id && cat.getTemplate(id)) templateIds.push(id)
    else warnings.push({ code: 'template_missing', message: `${actor.name || cls.name}: template "${t?.data?.name ?? id}" no está en el dataset; se omitió.` })
  }
  const base = new Set<string>(cls.base_features ?? []), optional = new Set<string>([...(cls.optional_features ?? []), ...(cls.auxiliary_node_features ?? [])])
  for (const id of templateIds) { const t = cat.getTemplate(id); for (const f of t.base_features ?? []) base.add(f); for (const f of t.optional_features ?? []) optional.add(f) }
  const optionalFeatureIds: string[] = []
  for (const f of actor.features ?? []) {
    const id = typeof f === 'string' ? f : f?.id
    if (!id || base.has(id)) continue
    if (optional.has(id)) optionalFeatureIds.push(id)
    else warnings.push({ code: 'feature_unknown', message: `${actor.name || cls.name}: el sistema "${f?.data?.name ?? id}" no pertenece a la clase ni a sus templates en el dataset; se omitió.` })
  }
  const side = String(o.side ?? 'enemy').toLowerCase() === 'ally' ? 'ally' : 'enemy'
  return {
    unit: { id: o.id || actor.id || randomUUID(), classId, name: actor.name || cls.name, tier, templateIds, optionalFeatureIds, reinforcement: !!o.reinforcement, side },
    warnings
  }
}

/** Importa uno o más NPC sueltos (o los combatientes NPC de un encuentro). */
export function importCompconNpcs(json: any, cat: LancerCatalog) {
  const units: UnitInstance[] = [], warnings: ImportWarning[] = []
  for (const it of items(json)) {
    if (isV2Npc(it)) { warnings.push({ code: 'v2', message: `${it.name || 'NPC'}: formato COMP/CON v2; ábrelo en COMP/CON 3 y vuelve a exportarlo.` }); continue }
    if (it?.itemType?.toLowerCase?.() === 'encounter') { const r = importCompconEncounter(it, cat); units.push(...r.encounter.units); warnings.push(...r.warnings); continue }
    if (!it?.npcType && !it?.class) { warnings.push({ code: 'not_npc', message: 'Un elemento del archivo no es un NPC de COMP/CON; se omitió.' }); continue }
    const r = unitFromCompcon(it, cat, { id: randomUUID() })
    if (r.unit) units.push(r.unit)
    warnings.push(...r.warnings)
  }
  if (!units.length && !warnings.length) throw fail('El archivo no contiene NPC')
  return { units, warnings }
}

/** Importa un encuentro de COMP/CON 3 (o el primero de una colección). */
export function importCompconEncounter(json: any, cat: LancerCatalog): { encounter: EncounterData; warnings: ImportWarning[] } {
  const list = items(json)
  if (list.some(isV2Encounter)) throw fail('Encuentro en formato COMP/CON v2: ábrelo en COMP/CON 3 y vuelve a exportarlo.')
  const e = list.find(x => x?.itemType?.toLowerCase?.() === 'encounter')
  if (!e) throw fail('El archivo no contiene un encuentro de COMP/CON ("itemType": "Encounter").')
  const warnings: ImportWarning[] = []
  if (list.filter(x => x?.itemType?.toLowerCase?.() === 'encounter').length > 1) warnings.push({ code: 'collection', message: 'La colección tiene varios encuentros; se importó el primero.' })
  const v = e.vtt
  // sitrep y entorno: por id; si no, por nombre
  const sitreps = cat.listSitreps(), envs = cat.listEnvironments()
  const sitrepId = (v?.sitrepId && cat.getSitrep(v.sitrepId) ? v.sitrepId : undefined)
    ?? sitreps.find(s => s.id === e.sitrep?.id)?.id ?? sitreps.find(s => s.name.toLowerCase() === String(e.sitrep?.name ?? '').toLowerCase())?.id
  if (e.sitrep?.name && !sitrepId) warnings.push({ code: 'sitrep_missing', message: `Sitrep "${e.sitrep.name}" no está en el dataset; el encuentro queda sin Sitrep.` })
  const envId = (v?.environmentId && cat.getEnvironment(v.environmentId) ? v.environmentId : undefined)
    ?? envs.find(x => x.id === e.environment?.id || x.name.toLowerCase() === String(e.environment?.name ?? '').toLowerCase())?.id
  if (e.environment?.name && !envId) warnings.push({ code: 'env_missing', message: `Entorno "${e.environment.name}" no está en el dataset; se omitió.` })

  let units: UnitInstance[] = []
  let pilots = 0
  if (Array.isArray(v?.units)) {
    for (const u of v.units) { if (cat.getClass(u.classId)) units.push(u); else warnings.push({ code: 'class_missing', message: `${u.name}: la clase ${u.classId} ya no está en el dataset; se omitió.` }) }
  } else {
    for (const c of e.combatants ?? []) {
      const type = String(c?.type ?? 'unit').toLowerCase()
      if (type === 'pilot') { pilots++; continue }
      if (type !== 'unit') { warnings.push({ code: 'combatant_type', message: `${c?.actor?.name ?? 'Combatiente'}: tipo "${type}" no se modela; se omitió.` }); continue }
      const r = unitFromCompcon(c.actor ?? c.npc, cat, { id: c.id, side: c.side, reinforcement: c.reinforcement })
      if (r.unit) units.push(r.unit)
      warnings.push(...r.warnings)
    }
    if (pilots) warnings.push({ code: 'pilots', message: `El encuentro incluye ${pilots} piloto(s): se usan como cantidad de jugadores; los pilotos no se importan como unidades.` })
    if (!v) warnings.push({ code: 'll_default', message: 'COMP/CON no guarda el License Level del encuentro: revisa el LL (por defecto 0).' })
  }
  const encounter: EncounterData = {
    name: String(e.name || 'Encuentro importado'), licenseLevel: Number.isInteger(v?.licenseLevel) ? v.licenseLevel : 0,
    playerCount: Number.isInteger(v?.playerCount) ? v.playerCount : pilots || 4,
    sitrepId, environmentId: envId, objectiveIds: Array.isArray(v?.objectiveIds) ? v.objectiveIds.filter((id: string) => cat.getObjective(id)) : [],
    gmNotes: String(e.gmDescription ?? ''),
    ...(typeof v?.sitrepMultiplierOverride === 'number' ? { sitrepMultiplierOverride: v.sitrepMultiplierOverride } : {}),
    config: mergeConfig(v?.difficulty?.config ?? DEFAULT_CONFIG), units
  }
  return { encounter, warnings }
}
