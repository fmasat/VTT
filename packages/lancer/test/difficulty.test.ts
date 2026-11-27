import { describe, expect, it } from 'vitest'
import { classify, deriveUnit, evaluateEncounter, recommendedTiers } from '../src'
import { catalog, unit } from './helpers'

const cat = catalog()
const base = { name: 't', licenseLevel: 1, playerCount: 4, objectiveIds: [], gmNotes: '' }

describe('umbrales', () => {
  it.each([[59.9, 'trivial'], [60, 'easy'], [84.9, 'easy'], [85, 'balanced'], [110, 'balanced'], [110.01, 'hard'], [135, 'hard'], [135.01, 'lethal']])('%s%% -> %s', (p, c) => {
    expect(classify(p as number)).toBe(c)
  })
})

describe('tiers recomendados por LL', () => {
  it.each([[0, [1]], [3, [1]], [4, [1, 2]], [5, [1, 2]], [6, [2]], [8, [2, 3]], [9, [2, 3]], [10, [3]], [12, [3]]])('LL %s', (ll, t) => {
    expect(recommendedTiers(ll as number)).toEqual(t)
  })
})

describe('unidades derivadas (campos estructurados del LCP)', () => {
  it('NPC estándar', () => expect(deriveUnit(unit('npcc_assault'), cat, 4)).toMatchObject({ activations: 1, structure: 1, stress: 1, power: 1 }))
  it('Grunt: 0,25 de power, 1 Structure y 1 Stress', () => expect(deriveUnit(unit('npcc_assault', { templateIds: ['npct_grunt'] }), cat, 4)).toMatchObject({ structure: 1, stress: 1, power: 0.25 }))
  it('Veteran: 2 Structure/Stress, 1 activación, 1,5 de power', () => expect(deriveUnit(unit('npcc_assault', { templateIds: ['npct_veteran'] }), cat, 4)).toMatchObject({ activations: 1, structure: 2, stress: 2, power: 1.5 }))
  it('Elite: 2 activaciones, 2 Structure/Stress, 2 de power', () => expect(deriveUnit(unit('npcc_assault', { templateIds: ['npct_elite'] }), cat, 4)).toMatchObject({ activations: 2, structure: 2, stress: 2, power: 2 }))
  it('Ultra: 4 de power; 3er turno con 5+ jugadores', () => {
    expect(deriveUnit(unit('npcc_assault', { templateIds: ['npct_ultra'] }), cat, 4)).toMatchObject({ activations: 2, structure: 4, stress: 4, power: 4 })
    expect(deriveUnit(unit('npcc_assault', { templateIds: ['npct_ultra'] }), cat, 5).activations).toBe(3)
  })
  it('Commander (power del LCP, no de la tabla de ejemplo)', () => expect(deriveUnit(unit('npcc_assault', { templateIds: ['npct_commander'] }), cat, 4)).toMatchObject({ structure: 2, stress: 2, power: 1.5 }))
  it('template sin power impreso = 20 (Marine)', () => expect(deriveUnit(unit('npcc_assault', { templateIds: ['ows_npct_marine'] }), cat, 4).power).toBeCloseTo(1.2))
  it('Tempest: 2/2/3 activaciones y power 2', () => {
    expect(deriveUnit(unit('sirenssong_npcc_tempest', { tier: 3 }), cat, 4)).toMatchObject({ activations: 3, power: 2 })
  })
  it('Behemoth: ajuste documentado de Structure y activaciones', () => {
    const d = deriveUnit(unit('encombat_special_npcc_behemoth'), cat, 4)
    expect(d).toMatchObject({ activations: 2, structure: 4, stress: 4, power: 4 })
    expect(d.notes.join(' ')).toMatch(/Enhanced Combat/)
  })
})

describe('motor de dificultad (modo comunitario)', () => {
  it('ejemplo del enunciado: 100% activaciones y 125% Stress = 112,5% -> Difícil', () => {
    const units = [...Array(4)].map(() => unit('npcc_assault', { templateIds: ['npct_veteran'] })).concat([...Array(2)].map(() => unit('npcc_assault')))
    const m = evaluateEncounter({ ...base, units }, cat)
    expect(m.total.activations.percent).toBeCloseTo(100)
    expect(m.total.stress.percent).toBeCloseTo(125)
    expect(m.combinedPercent).toBeCloseTo(112.5)
    expect(m.classification).toBe('hard')
  })
  it('no oculta excesos individuales aunque el promedio los suavice', () => {
    const units = [...Array(6)].map(() => unit('npcc_assault', { templateIds: ['npct_veteran'] }))
    const m = evaluateEncounter({ ...base, units }, cat)
    expect(m.total.stress.percent).toBeCloseTo(150)
    expect(m.individualExcess.map(e => e.metric)).toContain('stress')
  })
  it('los pesos son configurables', () => {
    const units = [...Array(4)].map(() => unit('npcc_assault', { templateIds: ['npct_veteran'] })).concat([...Array(2)].map(() => unit('npcc_assault')))
    const m = evaluateEncounter({ ...base, units, config: { weights: { activations: 1, stress: 3 } } as any }, cat)
    expect(m.combinedPercent).toBeCloseTo((100 + 3 * 125) / 4)
  })
  it('los refuerzos se separan del despliegue inicial', () => {
    const units = [unit('npcc_assault'), unit('npcc_assault', { reinforcement: true })]
    const m = evaluateEncounter({ ...base, units }, cat)
    expect(m.total.activations.current).toBe(2)
    expect(m.initial.activations.current).toBe(1)
  })
  it('un aliado cancela a un hostil igual (misma intensidad, todas las métricas)', () => {
    const solo = evaluateEncounter({ ...base, units: [unit('npcc_assault')] }, cat)
    const par = evaluateEncounter({ ...base, units: [unit('npcc_assault'), unit('npcc_assault', { side: 'ally' })] }, cat)
    expect(solo.total.activations.current).toBe(1)
    expect(par.total.activations.current).toBe(0)
    expect(par.total.stress.current).toBe(0)
    expect(par.total.power.current).toBe(0)
    expect(par.allied.activations).toBe(1)
    expect(par.hostile.activations).toBe(1)
  })
  it('el neto nunca baja de 0 y un aliado reduce el índice', () => {
    const hostiles = [...Array(6)].map(() => unit('npcc_assault'))
    const sin = evaluateEncounter({ ...base, units: hostiles }, cat)
    const con = evaluateEncounter({ ...base, units: [...hostiles, unit('npcc_assault', { side: 'ally' })] }, cat)
    expect(con.combinedPercent).toBeLessThan(sin.combinedPercent)
    const solo = evaluateEncounter({ ...base, units: [unit('npcc_assault', { side: 'ally' }), unit('npcc_assault', { side: 'ally' })] }, cat)
    expect(solo.total.activations.current).toBe(0)
  })
  it('un aliado refuerzo no reduce el despliegue inicial', () => {
    const m = evaluateEncounter({ ...base, units: [unit('npcc_assault'), unit('npcc_assault', { side: 'ally', reinforcement: true })] }, cat)
    expect(m.initial.activations.current).toBe(1)
    expect(m.total.activations.current).toBe(0)
  })
  it('balanceado 85–110%: una activación o un Stress de más no rompe el índice', () => {
    // 4 PJ: recomendado 6 activaciones y 8 Stress (comunitario)
    const n = (k: number) => evaluateEncounter({ ...base, units: [...Array(k)].map(() => unit('npcc_assault')) }, cat)
    expect(n(6).combinedPercent).toBeCloseTo(87.5)
    expect(n(6).classification).toBe('balanced')
    expect(n(7).combinedPercent).toBeCloseTo(102.08, 1)
    expect(n(7).classification).toBe('balanced')
    expect(n(8).classification).toBe('hard')
  })
})

describe('Sitreps y modo power', () => {
  it('Holdout (2x): duplica lo recomendado', () => {
    const m = evaluateEncounter({ ...base, sitrepId: 'encombat_sitrep_10_holdout', units: [unit('npcc_assault')] }, cat)
    expect(m.sitrep.multiplier).toBe(2)
    expect(m.total.activations.recommended).toBeCloseTo(12)
  })
  it('Gauntlet (1,5x, un tercio desplegado)', () => {
    const m = evaluateEncounter({ ...base, sitrepId: 'encombat_sitrep_09_gauntlet', units: [unit('npcc_assault')] }, cat)
    expect(m.sitrep.multiplier).toBe(1.5)
    expect(m.initial.activations.recommended).toBeCloseTo(6 * 1.5 / 3)
  })
  it('Breach and Clear: rango 1x-2x ("hasta el doble"), por defecto el máximo', () => {
    const m = evaluateEncounter({ ...base, sitrepId: 'encombat_sitrep_03_breach_and_clear', units: [] }, cat)
    expect(m.sitrep.multiplier).toBe(2)
    expect(m.sitrep.defaultMultiplier).toBe(2)
  })
  it('el multiplicador del Sitrep se puede ajustar entre 0,5 y 2', () => {
    const f = (o: number) => evaluateEncounter({ ...base, sitrepId: 'encombat_sitrep_03_breach_and_clear', sitrepMultiplierOverride: o, units: [] }, cat).sitrep
    expect(f(1.25).multiplier).toBe(1.25)
    expect(f(1.25).defaultMultiplier).toBe(2)
    expect(f(9).multiplier).toBe(2)
    expect(f(0.1).multiplier).toBe(0.5)
  })
  it('modo power: 1,5 a 2 power por PJ, objetivo en el punto medio', () => {
    const units = [...Array(7)].map(() => unit('npcc_assault'))
    const m = evaluateEncounter({ ...base, units, config: { mode: 'power' } as any }, cat)
    expect(m.total.power.recommendedMin).toBeCloseTo(6)
    expect(m.total.power.recommendedMax).toBeCloseTo(8)
    expect(m.combinedPercent).toBeCloseTo(100)
    expect(m.classification).toBe('balanced')
  })
  it('modo power: el objetivo puede ser el mínimo o el máximo', () => {
    const units = [...Array(6)].map(() => unit('npcc_assault'))
    expect(evaluateEncounter({ ...base, units, config: { mode: 'power', power: { target: 'min' } } as any }, cat).combinedPercent).toBeCloseTo(100)
    expect(evaluateEncounter({ ...base, units, config: { mode: 'power', power: { target: 'max' } } as any }, cat).combinedPercent).toBeCloseTo(75)
  })
})

describe('avisos (no bloquean)', () => {
  it('tier fuera de lo recomendado', () => {
    const m = evaluateEncounter({ ...base, licenseLevel: 0, units: [unit('npcc_assault', { tier: 3 })] }, cat)
    expect(m.warnings.some(w => w.code === 'tier')).toBe(true)
  })
  it('templates en conflicto y clases que no admiten templates', () => {
    const m = evaluateEncounter({ ...base, units: [unit('npcc_assault', { templateIds: ['npct_elite', 'npct_grunt'] }), unit('npcc_human', { templateIds: ['npct_elite'] })] }, cat)
    const codes = m.warnings.map(w => w.code)
    expect(codes).toContain('template-conflict'); expect(codes).toContain('template-ban')
  })
  it('NPC específicos de Sitrep se señalan', () => {
    const m = evaluateEncounter({ ...base, units: [unit('encombat_special_npcc_train')] }, cat)
    expect(m.warnings.some(w => w.code === 'restricted')).toBe(true)
  })
})

describe('Sitreps del Core Rulebook (pp. 267-273)', () => {
  it('Recon se agregó desde el Core; los otros cinco conservan la versión de Enhanced Combat', () => {
    const recon = cat.getSitrep('core_sitrep_06_recon')
    expect(recon).toMatchObject({ edition: 'core', core_number: 6, name: 'Recon' })
    expect(recon.reinforcements.per_round).toEqual({ min: 1, max: 1 })
    for (const [id, page] of [['encombat_sitrep_05_control', 268], ['encombat_sitrep_07_escort', 269], ['encombat_sitrep_08_extraction', 270], ['encombat_sitrep_09_gauntlet', 271], ['encombat_sitrep_10_holdout', 272]] as const) {
      const s = cat.getSitrep(id)
      expect(s.edition).toBe('enhanced_combat'); expect(s.core_equivalent.core_page).toBe(page)
    }
    expect(cat.listSitreps().filter(s => s.id.startsWith('core_sitrep_'))).toHaveLength(1)
  })
  it('un encuentro con Recon calcula métricas', () => {
    const m = evaluateEncounter({ ...base, sitrepId: 'core_sitrep_06_recon', units: [unit('npcc_assault')] }, cat)
    expect(m.sitrep.multiplier).toBe(1); expect(m.total.activations.recommended).toBeCloseTo(6)
  })
})

describe('NPC exclusivos', () => {
  it('se ocultan por defecto en la búsqueda y aparecen con includeRestricted', () => {
    expect(cat.searchClasses({}).some(c => c.id === 'encombat_special_npcc_train')).toBe(false)
    expect(cat.searchClasses({ includeRestricted: true }).some(c => c.id === 'encombat_special_npcc_train')).toBe(true)
  })
  it('Sitreps y objetivos publican los NPC que exigen', () => {
    expect(cat.listSitreps().find(s => s.id === 'encombat_sitrep_20_train_heist')?.relatedNpcIds).toEqual(['encombat_special_npcc_train'])
    expect(cat.listObjectives().find(o => o.id === 'encombat_objective_09_contract_killer')?.relatedNpcIds).toEqual(['encombat_special_npcc_contract_killer'])
  })
})
