/**
 * Acciones de cada habilidad (sistema, rasgo, core, feature de NPC) tal como las declaran los datos oficiales.
 *
 * Fuente: el campo `actions[].activation` / `frequency` de los paquetes de Massif (frames y sistemas de PJ), el
 * `core_system.activation` / `use` / `deactivation` de los frames y los tags de acción de las features de NPC del LCP
 * (`tg_quick_action`, `tg_full_action`, `tg_protocol`, `tg_reaction`, `tg_free_action`, `tg_round`, `tg_turn`).
 *
 * Antes la interfaz adivinaba el costo con los tags (los sistemas de PJ no los traen: se trataban todos como rápidos)
 * y el core se usaba siempre como acción rápida. Con esto el servidor cobra lo que dice el dato.
 */
import type { Tag } from './types'

export type ActCost = 'quick' | 'full' | 'free' | 'protocol' | 'reaction' | 'quick_tech' | 'full_tech' | 'invade' | 'none'
export interface AbilityFreq { n: number; per: 'round' | 'turn' | 'scene' }
export interface AbilityAction {
  name: string
  cost: ActCost
  freq?: AbilityFreq
  detail: string
  /** Solo mientras el CORE POWER está activo (acciones `active_actions` del core). */
  coreActive?: boolean
  /** Termina el efecto del core (`deactivation`). */
  deactivate?: boolean
}

export const TECH_COSTS: ActCost[] = ['quick_tech', 'full_tech', 'invade']
export const isTechCost = (c: ActCost) => TECH_COSTS.includes(c)
/** Acción del turno que consume cada costo (las de tech se cobran como rápida o completa, p. 69). */
export const spendOf = (c: ActCost): 'quick' | 'full' | 'free' | 'protocol' | 'reaction' | 'none' =>
  c === 'quick_tech' || c === 'invade' ? 'quick' : c === 'full_tech' ? 'full' : c

/** "Quick", "Full Tech", "Reaction", "None"… → costo. Sin dato: null. */
export function costFromActivation(v: unknown): ActCost | null {
  const s = String(v ?? '').trim().toLowerCase()
  if (!s) return null
  if (s === 'quick') return 'quick'
  if (s === 'full') return 'full'
  if (s === 'free') return 'free'
  if (s === 'protocol') return 'protocol'
  if (s === 'reaction') return 'reaction'
  if (s === 'quick tech') return 'quick_tech'
  if (s === 'full tech') return 'full_tech'
  if (s === 'invade') return 'invade'
  if (s === 'none' || s === 'passive') return 'none'
  return null
}

/** "1/round", "2/Round", "1/turn", "1/scene" → frecuencia. */
export function parseFreq(v: unknown): AbilityFreq | undefined {
  const m = /(\d+)\s*\/\s*(round|turn|scene|encounter|mission)/i.exec(String(v ?? ''))
  if (!m) return undefined
  const per = m[2].toLowerCase()
  return { n: Number(m[1]), per: per === 'round' ? 'round' : per === 'turn' ? 'turn' : 'scene' }
}

const actionOf = (a: any, fallbackName: string, extra: Partial<AbilityAction> = {}): AbilityAction => ({
  name: String(a.name ?? fallbackName),
  cost: costFromActivation(a.activation) ?? 'quick',
  ...(parseFreq(a.frequency) ? { freq: parseFreq(a.frequency) } : {}),
  detail: String(a.detail ?? ''),
  ...extra
})

/**
 * Sistema de PJ: sus `actions`. Sin acciones, los desplegables se despliegan con la activación que declaran
 * (por defecto rápida, p. 105). Sin nada de eso es pasivo.
 */
export function pcSystemActions(sd: any): AbilityAction[] {
  const acts = (sd?.actions ?? []).map((a: any) => actionOf(a, sd.name))
  if (acts.length) return acts
  const dep = (sd?.deployables ?? [])[0]
  if (dep) return [{ name: `Desplegar ${dep.name ?? sd.name}`, cost: costFromActivation(dep.activation) ?? 'quick', detail: String(dep.detail ?? '') }]
  return [{ name: sd?.name ?? 'Sistema', cost: 'none', detail: '' }]
}

/**
 * Rasgo de frame: sus `actions`; si no tiene, es pasivo. La frecuencia "1/round", "1/scene"… del texto se conserva
 * (la usan rasgos que el dato no trae como acción, p. ej. "1/scene").
 */
export function traitActions(t: any): AbilityAction[] {
  const acts = (t?.actions ?? []).map((a: any) => actionOf(a, t.name))
  if (acts.length) return acts
  return [{ name: String(t?.name ?? 'Rasgo'), cost: 'none', detail: '', ...(parseFreq(t?.description) ? { freq: parseFreq(t.description) } : {}) }]
}

/** Duración del core activo según `use` (p. ej. "Encounter" = el resto de la escena, "Next Turn" = hasta el fin del próximo turno). */
export type CoreDuration = 'scene' | 'next_turn' | 'instant'
export function coreDuration(cs: any): CoreDuration {
  const u = String(cs?.use ?? '').toLowerCase()
  if (u === 'encounter' || u === 'mission' || u === 'scene') return 'scene'
  if (u === 'next turn' || u === 'turn') return 'next_turn'
  return 'instant'
}

/** Acciones del core: activarlo (costo del dato), desactivarlo si el dato lo prevé y las acciones que habilita mientras está activo. */
export function coreActions(cs: any): AbilityAction[] {
  const out: AbilityAction[] = [{ name: String(cs?.active_name ?? cs?.name ?? 'Core'), cost: costFromActivation(cs?.activation) ?? 'quick', detail: String(cs?.active_effect ?? '') }]
  // Core instantáneo (sin `use`): la acción activa ES el uso del core (p. ej. Omni-harpoon del Blackbeard, Divine Punishment
  // del Monarch), así que no se repite. Con duración, las `active_actions` se habilitan mientras dura.
  if (coreDuration(cs) !== 'instant') for (const a of cs?.active_actions ?? []) out.push(actionOf(a, cs.active_name ?? 'Core', { coreActive: true }))
  else if ((cs?.active_actions ?? []).length) out[0].detail = [out[0].detail, ...cs.active_actions.map((a: any) => `${a.name}: ${a.detail ?? ''}`)].filter(Boolean).join('\n')
  if (cs?.deactivation) out.push({ name: `Desactivar ${cs.active_name ?? cs.name ?? 'core'}`, cost: costFromActivation(cs.deactivation) ?? 'protocol', detail: '', coreActive: true, deactivate: true })
  return out
}

/** Parte pasiva del core (siempre en efecto) y las acciones que da. */
export function corePassiveActions(cs: any): AbilityAction[] {
  const acts = (cs?.passive_actions ?? []).map((a: any) => actionOf(a, cs.passive_name ?? cs.name))
  return acts.length ? acts : [{ name: String(cs?.passive_name ?? cs?.name ?? 'Core'), cost: 'none', detail: '' }]
}

const NPC_TAG_COST: [string, ActCost][] = [['tg_full_action', 'full'], ['tg_quick_action', 'quick'], ['tg_protocol', 'protocol'], ['tg_free_action', 'free'], ['tg_reaction', 'reaction']]
/**
 * Feature de NPC (LCP): una acción por cada tag de acción; las de tipo Reaction son reacciones aunque no traigan el tag;
 * los Tech son QUICK TECH o FULL TECH según `tech_type`; sin tag son pasivas. `tg_round` = N/round y `tg_turn` = N/turn
 * (valor del tag, 1 por defecto); un texto que empieza con "1/round" u "Once per round" cuenta igual.
 */
export function npcFeatureActions(f: any, tags: Tag[]): AbilityAction[] {
  const has = (id: string) => tags.some(t => t.id === id)
  const val = (id: string) => { const n = Number(tags.find(t => t.id === id)?.val); return Number.isFinite(n) && n > 0 ? n : 1 }
  const freq: AbilityFreq | undefined = has('tg_round') ? { n: val('tg_round'), per: 'round' } : has('tg_turn') ? { n: val('tg_turn'), per: 'turn' }
    : /^\s*(\d+\s*\/\s*(round|turn)|once per (round|turn))/i.test(String(f?.effect ?? '')) ? (parseFreq(f.effect) ?? { n: 1, per: /once per turn/i.test(f.effect) ? 'turn' : 'round' }) : undefined
  const base = { detail: '', ...(freq ? { freq } : {}) }
  if (f?.type === 'Weapon') return []
  if (f?.type === 'Tech') return [{ name: String(f.name), cost: /full/i.test(String(f.tech_type ?? '')) ? 'full_tech' : 'quick_tech', ...base }]
  const out: AbilityAction[] = []
  for (const [id, cost] of NPC_TAG_COST) if (has(id)) out.push({ name: String(f.name), cost, ...base })
  if (f?.type === 'Reaction' && !out.some(a => a.cost === 'reaction')) out.push({ name: String(f.name), cost: 'reaction', ...base })
  if (!out.length) out.push({ name: String(f?.name ?? 'Feature'), cost: 'none', ...base })
  return out
}

/** Calor propio de un sistema (`tg_heat_self`). */
export const heatSelfOf = (tags: Tag[]) => { const t = tags.find(x => x.id === 'tg_heat_self'); const n = Number(t?.val); return Number.isFinite(n) && n > 0 ? n : 0 }
