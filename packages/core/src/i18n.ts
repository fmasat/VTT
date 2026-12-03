/**
 * Traducción de contenido por cadenas: un mapa texto original → texto traducido que se aplica sobre cualquier JSON
 * (respuestas de la API, vistas del combate) sin tocar los contratos de datos. Lo usa cada Ruleset con sus propias
 * traducciones; el Core no conoce ningún sistema.
 *
 * Coincidencia exacta tras normalizar espacios. Para textos con valores por tier entre llaves ({6/8/10}) se guardan
 * también las variantes ya resueltas por tier, y para textos con HTML, la variante sin etiquetas, porque el motor
 * suele mostrar esas formas. Si un texto largo no coincide entero se prueba línea por línea.
 */
export type TranslationMap = Map<string, string>

export const normText = (s: string) => s.replace(/\s+/g, ' ').trim()
const stripHtml = (s: string) => s.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
const TIER = /\{([^{}/]+(?:\/[^{}/]+){2})\}/g

export function buildTranslationMap(...tables: Record<string, string>[]): TranslationMap {
  const m: TranslationMap = new Map()
  const put = (a: string, b: string) => { const k = normText(a); if (k.length > 1 && b && k !== normText(b) && !m.has(k)) m.set(k, b) }
  for (const t of tables) for (const [src, dst] of Object.entries(t)) {
    if (src.startsWith('_') || typeof dst !== 'string' || !dst.trim()) continue
    put(src, dst)
    if (/<[a-z]/i.test(src)) put(stripHtml(src), stripHtml(dst))
    const a = [...src.matchAll(TIER)], b = [...dst.matchAll(TIER)]
    if (a.length && a.length === b.length) for (let i = 0; i < 3; i++) {
      const s = src.replace(TIER, (_x, g) => g.split('/')[i]), d = dst.replace(TIER, (_x, g) => g.split('/')[i])
      put(s, d); if (/<[a-z]/i.test(s)) put(stripHtml(s), stripHtml(d))
    }
  }
  return m
}

export function translateText(s: string, map: TranslationMap): string {
  if (s.length < 2 || !map.size) return s
  const hit = map.get(normText(s)); if (hit !== undefined) return hit
  if (s.includes('\n')) {
    let changed = false
    const out = s.split('\n').map(line => { const t = map.get(normText(line)); if (t !== undefined) { changed = true; return t } return line })
    if (changed) return out.join('\n')
  }
  // Mensajes que citan un texto de contenido tras ": " (p. ej. "On hit (Arma): <texto>")
  const i = s.indexOf(': ')
  if (i > 0 && s.length - i > 12) { const t = map.get(normText(s.slice(i + 2))); if (t !== undefined) return s.slice(0, i + 2) + t }
  return s
}

/** Claves que nunca se traducen: identificadores, referencias y fuentes. */
const SKIP = /^(id|_?id|.*Id|.*_id|ids|key|kind|type|source|_source|url|href|src|image|icon|lcp|pdf|book|frame|license|manufacturer|source_id|code|hash|version)$/

/** Copia del valor con los textos traducidos. No toca claves de identificación. */
export function translateDeep<T>(v: T, map: TranslationMap): T {
  if (!map.size) return v
  const walk = (x: any, key?: string): any => {
    if (typeof x === 'string') return key && SKIP.test(key) ? x : translateText(x, map)
    if (Array.isArray(x)) return x.map(y => walk(y, key))
    if (x && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype) {
      const o: any = {}
      for (const [k, y] of Object.entries(x)) o[k] = SKIP.test(k) ? y : walk(y, k)
      return o
    }
    return x
  }
  return walk(v)
}
