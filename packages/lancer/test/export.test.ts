import { describe, expect, it } from 'vitest'
import { validateEncounterExport, validateNpcExport } from '@vtt/schemas'
import { exportEncounter, mergeConfig, type EncounterData } from '../src'
import { catalog, unit } from './helpers'

const cat = catalog()
const enc = (units: any[], extra: Partial<EncounterData> = {}): EncounterData & { id: string } => ({
  id: '11111111-1111-4111-8111-111111111111', name: 'Prueba', licenseLevel: 2, playerCount: 4, objectiveIds: [], gmNotes: 'notas privadas', config: mergeConfig(), units, ...extra
})

describe('exportación', () => {
  it('cumple el esquema con NPC del Core, template, sitrep y entorno', () => {
    const ace = unit('npcc_ace', { templateIds: ['npct_pirate'], optionalFeatureIds: ['npcf_chaff_launchers_ace'], name: 'Champ1' })
    const out: any = exportEncounter(enc([ace, unit('npcc_assault'), unit('npcc_assault', { reinforcement: true })], { sitrepId: 'encombat_sitrep_05_control', environmentId: 'Extreme Cold' }), cat)
    expect(validateEncounterExport(out)).toEqual({ valid: true, errors: [] })
    const a = out.combatants[0].actor
    expect(a.class.id).toBe('npcc_ace'); expect(a.templates[0].id).toBe('npct_pirate'); expect(a.tier).toBe(1)
    expect(a.features.map((f: any) => f.id)).toContain('npcf_chaff_launchers_ace')
    expect(a.features.every((f: any) => typeof f.instanceId === 'string')).toBe(true)
    expect(a.combat_data.stats.max).toMatchObject({ hp: 10, evasion: 12, speed: 5, structure: 1, stress: 1, activations: 1 })
    expect(out.combatants[2].reinforcement).toBe(true)
    expect(out.gmDescription).toBe('notas privadas'); expect(out.sitrep.name).toBe('Control')
    expect(out.vtt.licenseLevel).toBe(2)
  })
  it('cada NPC exportado cumple el esquema de NPC', () => {
    const out: any = exportEncounter(enc([unit('npcc_ace')]), cat)
    expect(validateNpcExport(out.combatants[0].actor).valid).toBe(true)
  })
  it('refleja Structure, Stress, HP y activaciones de los templates', () => {
    const out: any = exportEncounter(enc([unit('npcc_assault', { templateIds: ['npct_elite'] }), unit('npcc_assault', { templateIds: ['npct_grunt'] }), unit('npcc_assault', { templateIds: ['npct_ultra'] })]), cat)
    const m = (i: number) => out.combatants[i].actor.combat_data.stats.max
    expect(m(0)).toMatchObject({ structure: 2, stress: 2, activations: 2 })
    expect(m(1)).toMatchObject({ hp: 1, structure: 1, stress: 1 })
    expect(m(2)).toMatchObject({ structure: 4, stress: 4, activations: 2, hp: 20 })
  })
  it('conserva la separación Blueprint/Variant/Instance: mismo originId para igual variante, instanceId propio', () => {
    const a = unit('npcc_assault', { templateIds: ['npct_veteran'] }), b = unit('npcc_assault', { templateIds: ['npct_veteran'] }), c = unit('npcc_assault')
    const out: any = exportEncounter(enc([a, b, c]), cat)
    const o = out.combatants.map((x: any) => x.actor.originId); const i = out.combatants.map((x: any) => x.actor.instanceId)
    expect(o[0]).toBe(o[1]); expect(o[0]).not.toBe(o[2]); expect(new Set(i).size).toBe(3)
    expect(cat.getClass('npcc_assault').stats.hp).toEqual([15, 18, 21]) // el blueprint no se modifica
  })
  it('exporta NPC de otras fuentes (PDF) y específicos de Sitrep', () => {
    const out: any = exportEncounter(enc([unit('encombat_npcc_amplifier'), unit('sirenssong_npcc_tempest', { tier: 2 }), unit('encombat_special_npcc_behemoth', { optionalFeatureIds: ['encombat_special_gun_emplacement_behemoth'] }), unit('ows_npcc_mbt', { templateIds: ['ows_npct_marine'] })]), cat)
    expect(validateEncounterExport(out)).toEqual({ valid: true, errors: [] })
    expect(out.combatants[1].actor.combat_data.stats.max.activations).toBe(2)
    expect(out.combatants[2].actor.combat_data.stats.max.hp).toBe(30)
  })
})
