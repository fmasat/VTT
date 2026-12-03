import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { validateEncounterExport, validateNpcExport } from '@vtt/schemas'
import { compconPackId, exportEncounter, exportUnit, importCompconEncounter, importCompconNpcs, mergeConfig, type EncounterData } from '../src'
import { catalog, unit } from './helpers'

const fx = (n: string) => JSON.parse(readFileSync(new URL(`../../schemas/fixtures/${n}`, import.meta.url), 'utf8'))
const cat = catalog()

describe('COMP/CON: encuentros y NPC', () => {
  it('el LcpId se calcula como COMP/CON (coincide con el del ejemplo del usuario)', () => {
    expect(compconPackId('Massif Press', 'Lancer CORE NPCs')).toBe(fx('encounter.example.json').combatants[0].actor.brews[0].LcpId)
  })
  it('importa el encuentro de ejemplo exportado por COMP/CON', () => {
    const { encounter, warnings } = importCompconEncounter(fx('encounter.example.json'), cat)
    expect(encounter.name).toBeTruthy()
    expect(encounter.sitrepId).toBe('Lancer_Core_Book_BASIC_COMBAT')
    expect(encounter.environmentId).toBe('env_extremecold')
    const ace = encounter.units.find(u => u.classId === 'npcc_ace')!
    expect(ace).toMatchObject({ tier: 1, templateIds: ['npct_pirate'] })
    expect(encounter.units.length).toBe(fx('encounter.example.json').combatants.filter((c: any) => c.type === 'unit').length)
    expect(warnings.some(w => w.code === 'll_default')).toBe(true)
  })
  it('importa el NPC de ejemplo exportado por COMP/CON', () => {
    const { units } = importCompconNpcs(fx('npc.example.json'), cat)
    expect(units).toHaveLength(1); expect(units[0].classId).toBe(fx('npc.example.json').class.id)
  })
  it('ida y vuelta: lo exportado por el VTT es un encuentro COMP/CON válido y se reimporta igual', () => {
    const enc: EncounterData & { id: string } = {
      id: 'e1', name: 'Emboscada', licenseLevel: 5, playerCount: 3, sitrepId: 'encombat_sitrep_05_control', environmentId: undefined, objectiveIds: [], gmNotes: 'notas',
      config: mergeConfig({}), units: [unit('npcc_ace', { tier: 2, templateIds: ['npct_pirate'], optionalFeatureIds: ['npcf_boarding_leash_pirate'] }), unit('npcc_assault', { side: 'ally', reinforcement: true })]
    }
    const out: any = JSON.parse(JSON.stringify(exportEncounter(enc, cat, { now: 1 })))
    expect(validateEncounterExport(out)).toEqual({ valid: true, errors: [] })
    expect(out.itemType).toBe('Encounter')
    for (const c of out.combatants) expect(validateNpcExport(c.actor)).toEqual({ valid: true, errors: [] })
    // con la sección vtt: sin pérdida
    const a = importCompconEncounter(out, cat).encounter
    expect(a).toMatchObject({ licenseLevel: 5, playerCount: 3, sitrepId: 'encombat_sitrep_05_control', gmNotes: 'notas' })
    expect(a.units).toEqual(enc.units)
    // sin la sección vtt (como si viniera de COMP/CON): se reconstruyen las unidades desde class/templates/features
    delete out.vtt
    const b = importCompconEncounter(out, cat).encounter
    expect(b.units.map(u => ({ ...u, id: '' }))).toEqual(enc.units.map(u => ({ ...u, id: '' })))
  })
  it('NPC suelto: formato Unit de COMP/CON no instanciado', () => {
    const u = unit('npcc_ace', { tier: 3, templateIds: ['npct_veteran'] })
    const out: any = exportUnit(u, cat, 1)
    expect(validateNpcExport(out)).toEqual({ valid: true, errors: [] })
    expect(out).toMatchObject({ npcType: 'unit', is_instance: false, instanceId: '', tier: 3 })
    expect(importCompconNpcs(out, cat).units[0]).toMatchObject({ classId: 'npcc_ace', tier: 3, templateIds: ['npct_veteran'] })
  })
  it('solo declara LCP verificados y no deja daños en null', () => {
    const out: any = exportUnit(unit('npcc_assault'), cat, 1)
    expect(out.brews.map((b: any) => b.LcpName)).toEqual(['Lancer CORE NPCs'])
    const ec = cat.searchClasses({ source: 'enhanced_combat', includeRestricted: true })[0]
    const o2: any = exportUnit(unit(ec.id), cat, 1)
    expect(o2.brews).toEqual([])
    for (const f of o2.features) for (const d of f.data.damage ?? []) expect(d.damage.every((x: any) => x !== null)).toBe(true)
  })
  it('rechaza formatos v2 y archivos ajenos', () => {
    expect(() => importCompconEncounter({ name: 'x', npcs: [] }, cat)).toThrow(/v2/)
    expect(() => importCompconEncounter({ EXPORT_TYPE: 'Save Pilot', data: { itemType: 'pilot' } }, cat)).toThrow()
    expect(importCompconNpcs({ name: 'x', class: 'npcc_ace', items: [] }, cat).warnings[0].code).toBe('v2')
  })
})
