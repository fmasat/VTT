/**
 * Dados (p. 12–14). Todas las tiradas salen de un `rng` inyectado: crypto en el servidor, semilla fija en tests.
 */
export type Rng = (() => number) & { face?: (sides: number, label?: string) => number; label?: string }

/** Un dado. Si el rng trae `face` (dados físicos cargados a mano), el resultado sale de ahí. */
export const die = (rng: Rng, sides: number, label?: string) => (rng.face ? rng.face(sides, label ?? rng.label) : 1 + Math.floor(rng() * sides))

/** 1d3 = 1d6 a la mitad redondeando hacia arriba (p. 12). */
export const d3 = (rng: Rng, label?: string) => Math.ceil(die(rng, 6, label) / 2)

/** Pedido de dados físicos: la acción se vuelve a mandar con estos resultados (en orden). */
export class NeedDice extends Error {
  statusCode = 428
  constructor(readonly dice: { sides: number; label: string }[]) { super('Faltan resultados de dados') }
}
/**
 * Dados físicos: devuelve los valores cargados en orden; si faltan, sigue con valores provisorios para descubrir
 * qué otros dados hacen falta y al final pide todos los que faltaron (puede volver a pedir si una rama cambia).
 */
export function manualRng(faces: number[]): Rng & { missing: { sides: number; label: string }[] } {
  let i = 0
  const missing: { sides: number; label: string }[] = []
  const f: any = () => 0.5
  f.missing = missing
  f.face = (sides: number, label?: string) => {
    if (i < faces.length) {
      const v = Math.round(Number(faces[i++]))
      if (!(v >= 1 && v <= sides)) throw Object.assign(new Error(`Resultado inválido para d${sides}: ${v}`), { statusCode: 400 })
      return v
    }
    i++; missing.push({ sides, label: label ?? `d${sides}` })
    return Math.ceil(sides / 2)
  }
  return f
}

/**
 * Corte de dados físicos: si ya faltan resultados, la acción se detiene acá y se piden solo esos.
 * Se usa antes de una tirada que depende de otra (p. ej. System Trauma solo si la tabla de STRUCTURE lo pide),
 * para no pedir dados de una rama que quizá no ocurra. Con dados de la app o semilla no hace nada.
 */
export function diceBarrier(rng: Rng) {
  const missing = (rng as any).missing as unknown[] | undefined
  if (missing?.length) throw Object.assign(new Error('Faltan resultados de dados'), { diceBarrier: true, statusCode: 428 })
}

export interface DiceExpr { count: number; sides: number; mod: number }
/** "2d6+3", "1d3+1", "4", "1d6-1". null si no es una expresión de dados válida. */
export function parseDice(v: string | number): DiceExpr | null {
  if (typeof v === 'number') return Number.isFinite(v) ? { count: 0, sides: 0, mod: v } : null
  const s = String(v).replace(/\s+/g, '').toLowerCase()
  const m = /^(?:(\d*)d(\d+))?([+-]\d+)?$/.exec(s)
  if (!m || (!m[2] && !m[3])) { const n = Number(s); return Number.isFinite(n) && s !== '' ? { count: 0, sides: 0, mod: n } : null }
  return { count: m[2] ? Number(m[1] || 1) : 0, sides: m[2] ? Number(m[2]) : 0, mod: m[3] ? Number(m[3]) : 0 }
}

const rollSides = (rng: Rng, sides: number, label?: string) => (sides === 3 ? d3(rng, label ? `${label} (d3: tirá d6)` : 'd3 (tirá d6)') : die(rng, sides, label))

export interface DamageRoll { total: number; dice: number[]; kept: number[]; overkillHeat: number; expr: string }
/**
 * Tira una expresión de daño.
 * - Crítico (p. 64): se tiran el doble de dados y se quedan los más altos ("4d6 y elegir los dos más altos").
 * - OVERKILL (p. 105): cada dado que sale 1 da 1 de calor al atacante y se vuelve a tirar (también los nuevos 1).
 */
export function rollDamage(rng: Rng, v: string | number, opts: { crit?: boolean; overkill?: boolean } = {}): DamageRoll {
  const e = parseDice(v)
  if (!e) return { total: 0, dice: [], kept: [], overkillHeat: 0, expr: String(v) }
  let overkillHeat = 0
  const one = () => {
    const lbl = `daño ${v}${opts.crit ? ' (crítico)' : ''}`
    let x = rollSides(rng, e.sides, lbl)
    while (opts.overkill && x === 1) { overkillHeat++; x = rollSides(rng, e.sides, lbl + ' OVERKILL') }
    return x
  }
  const n = opts.crit ? e.count * 2 : e.count
  const dice = Array.from({ length: n }, one)
  const kept = [...dice].sort((a, b) => b - a).slice(0, e.count)
  return { total: Math.max(0, kept.reduce((a, b) => a + b, 0) + e.mod), dice, kept, overkillHeat, expr: String(v) }
}

/**
 * ACCURACY y DIFFICULTY (p. 13–14): se cancelan 1:1; con varios dados del mismo tipo se toma el más alto.
 * Devuelve el modificador (+/− el d6 más alto) y los dados tirados.
 */
export function rollAccuracy(rng: Rng, net: number, label = ''): { net: number; dice: number[]; bonus: number } {
  const n = Math.min(Math.abs(net), 20)
  if (!n) return { net: 0, dice: [], bonus: 0 }
  const dice = Array.from({ length: n }, () => die(rng, 6, `${net > 0 ? 'accuracy' : 'difficulty'}${label ? ' · ' + label : ''}`))
  const hi = Math.max(...dice)
  return { net, dice, bonus: net > 0 ? hi : -hi }
}

/** d20 + bonus + accuracy/difficulty. */
export function rollCheck(rng: Rng, bonus: number, net = 0, label = '') {
  const d20 = die(rng, 20, label ? `d20 · ${label}` : 'd20'), acc = rollAccuracy(rng, net, label)
  return { d20, bonus, acc, total: d20 + bonus + acc.bonus }
}

/** Valor por tier de un dato de NPC: número, [t1,t2,t3] o texto "2/+4/+6". */
export function tierValue(v: any, tier: number): number | null {
  if (v === undefined || v === null || v === '') return null
  if (Array.isArray(v)) return tierValue(v[Math.min(v.length, tier) - 1] ?? v[0], 1)
  if (typeof v === 'number') return v
  const s = String(v)
  if (s.includes('/')) { const parts = s.split('/'); return tierValue(parts[Math.min(parts.length, tier) - 1].replace('+', ''), 1) }
  const m = /-?\d+/.exec(s)
  return m ? Number(m[0]) : null
}
