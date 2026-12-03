import type { CombatRules } from '@vtt/core'
import { applyAction, combatStatus, queryCombat, viewCombat } from './engine'

export * from './types'
export * from './dice'
export * from './build'
export * from './geo'
export * from './engine'
export * from './fog'

export const LANCER_COMBAT_RULES: CombatRules = {
  apply: (state, action, ctx) => applyAction(state, action, ctx),
  view: (state, viewer) => viewCombat(state, viewer),
  query: (state, q, ctx) => queryCombat(state, q, ctx),
  status: (state) => combatStatus(state)
}
