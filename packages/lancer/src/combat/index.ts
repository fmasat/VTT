import type { CombatRules } from '@vtt/core'
import RULE_REFS_JSON from './rule-refs.json' with { type: 'json' }

/** Mensajes del motor que citan página del Core Rulebook (para el compendio). Generado desde combat/rules/*.ts. */
export const RULE_REFS: { term: string; pages: string[]; text: string }[] = RULE_REFS_JSON
import { applyAction, combatStatus, queryCombat, viewCombat } from './engine'

export * from './types'
export * from './dice'
export * from './build'
export * from './geo'
export * from './engine'
export * from './fog'
export * from './effects'
export * from './objectives'

export const LANCER_COMBAT_RULES: CombatRules = {
  apply: (state, action, ctx) => applyAction(state, action, ctx),
  view: (state, viewer) => viewCombat(state, viewer),
  query: (state, q, ctx) => queryCombat(state, q, ctx),
  status: (state) => combatStatus(state)
}
