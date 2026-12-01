import type { Ruleset } from '@vtt/core'
import type { LancerCatalog } from './catalog'
import { evaluateEncounter } from './difficulty'
import { exportEncounter } from './export'
import type { PcCatalog } from './pc/catalog'
import { exportPilot } from './pc/export'
import { validatePilot } from './pc/rules'
import { LANCER_COMBAT_RULES } from './combat'

export function createLancerRuleset(catalog: LancerCatalog, pc?: PcCatalog): Ruleset {
  return {
    id: 'lancer',
    name: 'Lancer RPG',
    evaluate: (enc) => evaluateEncounter(enc, catalog),
    exportEncounter: (enc, ctx) => exportEncounter(enc, catalog, ctx),
    combat: LANCER_COMBAT_RULES,
    ...(pc ? {
      validateCharacter: (c: any) => validatePilot(c, pc),
      exportCharacter: (id: string, c: any, ctx?: any) => exportPilot(id, c, pc, ctx?.now, ctx?.created)
    } : {})
  }
}
