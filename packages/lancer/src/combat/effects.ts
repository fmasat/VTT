/**
 * Efectos propuestos a partir del texto oficial de sistemas, armas (on hit / effect), core systems, rasgos y features de NPC.
 * El motor NO los aplica solo: el texto se convierte en una lista de propuestas que el jugador o el GM revisa, edita
 * (valores, objetivos, quitar o agregar) y confirma con la acción `apply_effects`. Las frases condicionales
 * ("if", "when", "each time"…) se proponen desmarcadas.
 */
import type { ConditionId, DamageType, StatusId } from './types'

export type EffectKind = 'damage' | 'heat' | 'condition' | 'status' | 'overshield' | 'heal' | 'clear_heat' | 'knockback' | 'save'
export type SkillKey = 'hull' | 'agi' | 'sys' | 'eng'
export interface ProposedEffect {
  kind: EffectKind
  /** Quién lo recibe según el texto: el que lo usa o el objetivo. */
  target: 'self' | 'target'
  amount?: number | string
  damageType?: DamageType
  ap?: boolean
  condition?: ConditionId
  status?: StatusId
  until?: 'next' | 'manual'
  /** Salvación: si falla, se aplican `effects`. */
  save?: { skill: SkillKey; effects: ProposedEffect[]; halfOnSuccess?: boolean }
  /** Frase del texto oficial de donde sale. */
  text: string
  /** Propuesto marcado (frase sin condiciones) o desmarcado. */
  checked: boolean
}

const CONDS: Record<string, ConditionId> = { immobilized: 'immobilized', impaired: 'impaired', jammed: 'jammed', 'lock on': 'lock_on', shredded: 'shredded', slowed: 'slowed', stunned: 'stunned' }
const STATS: Record<string, StatusId> = { prone: 'prone', invisible: 'invisible', hidden: 'hidden', exposed: 'exposed' }
const SKILL: Record<string, SkillKey> = { hull: 'hull', agility: 'agi', systems: 'sys', system: 'sys', engineering: 'eng' }
const COND_WORDS = /\b(if|when|whenever|each time|instead|while|after|before|the first time|unless|once per|you may|can choose)\b/i
const NUM = String.raw`(\d+(?:\s*\/\s*\d+){0,2}|\d*d\d+(?:\s*[+-]\s*\d+)?)`
const TYPE = String.raw`(kinetic|explosive|energy|burn|heat)`

export const plainText = (s: any) => String(s ?? '').replace(/\{([^{}]+)\}/g, '$1').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&rsquo;|&lsquo;/g, "'").replace(/&amp;/g, '&')

/** "2/3/4" según el tier (1–3); dados quedan como texto ("1d6+2") para tirarlos al aplicar. */
export function tierAmount(raw: string, tier = 1): number | string {
  const v = raw.replace(/\s+/g, '')
  if (/d/i.test(v)) return v
  const parts = v.split('/').map(Number)
  return parts[Math.min(parts.length, Math.max(1, tier)) - 1] ?? parts[0]
}

function sentences(text: string) {
  return plainText(text).split(/(?<=[.;:!?])\s+|\n+/).map(s => s.trim()).filter(Boolean)
}

/** Efectos de una frase (sin la salvación que los envuelve). */
function plainEffects(s: string, tier: number, defTarget: 'self' | 'target', checked: boolean): ProposedEffect[] {
  const out: ProposedEffect[] = []
  const selfish = (idx: number) => /\b(you|your mech|yourself|the user)\b[^.]{0,25}$/i.test(s.slice(Math.max(0, idx - 40), idx)) ? 'self' : defTarget
  // daño y calor
  for (const m of s.matchAll(new RegExp(String.raw`\b${NUM}\s*(?:\(AP\)\s*)?${TYPE}(?:\s+damage)?(\s*\(AP\)|\s+AP\b)?`, 'gi'))) {
    const pre = s.slice(Math.max(0, m.index! - 30), m.index!)
    if (/\b(resistance|immunity|immune|resist)\b[^.]*$/i.test(pre) || /\bbonus\b/i.test(s.slice(m.index!, m.index! + m[0].length + 8)) && !/\btakes?\b/i.test(pre)) continue
    if (/\+\s*$/.test(pre) && /accuracy|difficulty/i.test(s)) continue
    const type = m[2].toLowerCase()
    const amount = tierAmount(m[1], tier)
    const target = selfish(m.index!)
    // diferido ("a further 4 Heat at the start of its next turn"): se propone desmarcado
    const later = /^[^.;\d]{0,40}\bat the (?:start|end) of\b/i.test(s.slice(m.index! + m[0].length))
    const ck = checked && !later
    if (type === 'heat') out.push({ kind: 'heat', target, amount, text: s, checked: ck })
    else out.push({ kind: 'damage', target, amount, damageType: (type[0].toUpperCase() + type.slice(1)) as DamageType, ap: !!m[3] || /\(AP\)/.test(m[0]) || type === 'burn', text: s, checked: ck })
  }
  // condiciones y estados
  const until = /until the end of (?:their|its|your|the target'?s?) next turn|until the start of|until the end of (?:their|its|your) turn/i.test(s) ? 'next' : 'manual'
  for (const [w, id] of Object.entries(CONDS)) if (new RegExp(String.raw`\b(?:become|becomes|are|is|be|gain|gains|receive|receives|also)\s+(?:\w+\s+){0,3}?${w}\b|\bknocked\s+${w}\b`, 'i').test(s) || new RegExp(String.raw`\b${w}\b`, 'i').test(s) && /\b(become|becomes|be)\b/i.test(s) && !new RegExp(String.raw`immun\w*\s+to\s+(?:\w+,?\s+){0,4}${w}`, 'i').test(s) && !new RegExp(String.raw`clear\w*\s+(?:\w+\s+){0,3}${w}`, 'i').test(s))
    out.push({ kind: 'condition', target: defTarget, condition: id, until: id === 'lock_on' ? 'manual' : until, text: s, checked })
  for (const [w, id] of Object.entries(STATS)) if (new RegExp(String.raw`\b(?:knocked|become|becomes|be|is|are|knock(?:s)?\s+\w+)\s+(?:\w+\s+){0,2}?${w}\b`, 'i').test(s) && !new RegExp(String.raw`(lose|loses|clear|ceases? to be|immun\w*)\s+(?:\w+\s+){0,3}${w}`, 'i').test(s))
    out.push({ kind: 'status', target: /\b(you|the \w+)\s+(?:\w+\s+){0,2}?become\s+(invisible|hidden)/i.test(s) && (id === 'invisible' || id === 'hidden') ? 'self' : defTarget, status: id, text: s, checked })
  // OVERSHIELD, HP, calor que se limpia, empujes
  const os = new RegExp(String.raw`(?:${NUM}\s+overshield|overshield\s+${NUM})`, 'i').exec(s)
  if (os) out.push({ kind: 'overshield', target: /\b(you|yourself)\b/i.test(s) && !/\b(ally|allied|target)\b/i.test(s) ? 'self' : defTarget, amount: tierAmount(os[1] ?? os[2], tier), text: s, checked })
  const heal = new RegExp(String.raw`\bregains?\s+${NUM}\s+HP`, 'i').exec(s) ?? new RegExp(String.raw`\b(?:heal|restore)s?\s+${NUM}\s+HP`, 'i').exec(s)
  if (heal) out.push({ kind: 'heal', target: /\b(you|your mech)\s+(?:\w+\s+){0,1}regain/i.test(s) ? 'self' : defTarget, amount: tierAmount(heal[1], tier), text: s, checked })
  const ch = /\bclears?\s+(all|\d+)\s+heat\b/i.exec(s)
  if (ch) out.push({ kind: 'clear_heat', target: /\b(you|your mech)\b/i.test(s.slice(0, ch.index)) || !/\b(ally|allied|target|character)\b/i.test(s) ? 'self' : defTarget, amount: ch[1].toLowerCase() === 'all' ? 'all' : Number(ch[1]), text: s, checked })
  const kb = /\b(?:knocked|pushed|knock\w*|push\w*)\s+(?:\w+\s+){0,4}?(\d+)\s+spaces?\b/i.exec(s) ?? /\bknockback\s+(\d+)/i.exec(s)
  if (kb) out.push({ kind: 'knockback', target: defTarget, amount: Number(kb[1]), text: s, checked })
  return out
}

/** Propuestas a partir de un texto. `tier`: para valores x/y/z de NPC (PJ: 1). */
export function proposeEffects(text: any, opts: { tier?: number; defaultTarget?: 'self' | 'target' } = {}): ProposedEffect[] {
  const tier = opts.tier ?? 1, def = opts.defaultTarget ?? 'target'
  const out: ProposedEffect[] = []
  for (const s of sentences(String(text ?? ''))) {
    const checked = !COND_WORDS.test(s)
    // salvación: "must succeed on a HULL save or be knocked PRONE"; "On a failure, they take…"
    const sv = /\b(?:must\s+(?:succeed on|pass|make)|makes?|roll)\s+an?\s+(hull|agility|systems?|engineering)\s+save\b(.*)$/i.exec(s)
    if (sv) {
      const rest = sv[2].replace(/^\s*(?:or|;|,|\.)?\s*(?:on a failure,?)?/i, '')
      const inner = plainEffects(rest, tier, 'target', true)
      out.push({ kind: 'save', target: 'target', save: { skill: SKILL[sv[1].toLowerCase()], effects: inner, halfOnSuccess: false }, text: s, checked })
      continue
    }
    out.push(...plainEffects(s, tier, def, checked))
  }
  // "On a success, they take half damage" (frase siguiente a la salvación)
  const all = sentences(String(text ?? ''))
  for (const e of out) if (e.save) { const i = all.indexOf(e.text); const next = all.slice(i, i + 2).join(' '); if (/half (?:damage|on a success)|on a success,? (?:they )?take half|half if they pass/i.test(next)) e.save.halfOnSuccess = true }
  // un mismo efecto repetido en frases sucesivas se propone una vez
  const seen = new Set<string>()
  return out.filter(e => { const k = JSON.stringify([e.kind, e.target, e.amount, e.damageType, e.condition, e.status, e.save?.skill]); if (seen.has(k)) return false; seen.add(k); return true })
}
