// Registro del combate: filtros y formato de tiradas (sin estado de la pantalla).

/** [id, etiqueta, tipos de entrada (null = todas)] */
export const LOG_FILTERS = [['all', 'Todo', null], ['rolls', 'Tiradas', ['attack', 'check', 'save', 'roll', 'structure', 'stress', 'damage', 'heat']],
  ['fight', 'Ataques y daño', ['attack', 'damage', 'destroyed', 'structure', 'stress', 'heat', 'reaction']], ['move', 'Movimiento', ['move', 'place', 'flight']],
  ['notes', 'Notas y GM', ['gm', 'info', 'round', 'turn']]]

/** Detalle de dados de una entrada del registro, en una línea. */
export function rollsText(r) {
  if (Array.isArray(r)) return r.map(rollsText).join(' · ')
  if (!r || typeof r !== 'object') return String(r)
  return Object.entries(r).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `${k} ${typeof v === 'object' ? (Array.isArray(v) ? v.map(x => typeof x === 'object' ? rollsText(x) : x).join(',') : rollsText(v)) : v}`).join(' ')
}
