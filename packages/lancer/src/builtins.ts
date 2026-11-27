import type { ContentRecord } from '@vtt/core'

/** Elementos tomados del ejemplo de encuentro del usuario (Comp/Con). */
export const BUILTIN_RECORDS: ContentRecord[] = [
  { rulesetId: 'lancer', kind: 'sitrep', id: 'Lancer_Core_Book_BASIC_COMBAT', name: 'BASIC COMBAT', source: 'ejemplo_comp_con',
    data: { id: 'Lancer_Core_Book_BASIC_COMBAT', name: 'BASIC COMBAT', complexity: 'low',
      summary: 'A simple affair, with two sides facing off against each other until one of them is broken or destroyed.',
      victory_conditions: '', deployment: '', enemy_forces: { text: '', size_multiplier_of_normal_encounter: { min: 1, max: 1 }, deployed_fraction: null, reserve_fraction: null },
      reinforcements: { text: '' }, special_rules: {}, source: { book: 'Ejemplo de Encuentro exportable.json (Comp/Con)', verification: 'tomado del ejemplo del usuario' } } },
  { rulesetId: 'lancer', kind: 'environment', id: 'Extreme Cold', name: 'Extreme Cold', source: 'ejemplo_comp_con',
    data: { id: 'Extreme Cold', name: 'Extreme Cold', special_rules: 'Local cultures have adapted to the frozen climate, but mechs and pilots quickly freeze without a nearby source of heat.',
      source: { book: 'Ejemplo de Encuentro exportable.json (Comp/Con)', verification: 'texto parcial tomado del ejemplo del usuario' } } }
]
