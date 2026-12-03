import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { validatePilotExport } from '@vtt/schemas'
import { describe, expect, it } from 'vitest'
import { PcCatalog, emptyPilot, exportPilot, importPilot, loadDataset, normalizePilot, pilotSheet, validatePilot, type PilotData } from '../src'
import { DATA } from './helpers'

const storage = createSqliteStorage(':memory:')
storage.content.upsertMany(loadDataset(DATA))
const cat = new PcCatalog(storage.content)
const H = 'ktb-bond-harlequin'

function withBond(powers: { name: string; origin?: string }[], o: Partial<PilotData> = {}): PilotData {
  return normalizePilot({
    ...emptyPilot(), name: 'Pagliacci', callsign: 'Clown', licenseLevel: 0, ...o,
    bond: { bondId: H, xp: 3, stress: 2, maxStress: 8, powerSelections: 0, isBroken: false, answers: ['A high-tech stealth rig.', 'x'], minorIdeal: 'I pretended to be someone else for a time.',
      powers: powers.map(x => ({ name: x.name, origin: x.origin ?? H })), burdens: [{ title: 'Deuda', segments: 4, progress: 1 }], clocks: [] }
  })
}
const codes = (p: PilotData) => validatePilot(p, cat).issues.map(i => i.code)

describe('Bonds (KTB)', () => {
  it('carga los 8 bonds oficiales con poderes veteran y master', () => {
    const bonds = cat.list('bond')
    expect(bonds).toHaveLength(8)
    for (const b of bonds) {
      expect(b.data.powers.filter((x: any) => x.veteran)).toHaveLength(1)
      expect(b.data.powers.filter((x: any) => x.master)).toHaveLength(1)
    }
  })
  it('un poder en LL0 está completo; sin poderes avisa', () => {
    expect(codes(withBond([{ name: 'Masquerade' }]))).not.toContain('bond_powers_left')
    expect(codes(withBond([]))).toContain('bond_powers_left')
  })
  it('el poder master exige cuatro poderes del bond incluido el veteran (texto oficial)', () => {
    expect(codes(withBond([{ name: 'Masquerade' }, { name: 'Silvertongue' }]))).toContain('bond_master_req')
    const ok = withBond(['Masquerade', 'Ridi Pagliacci', 'Gallows Humor', 'Mockingbird', 'Boon of Chaos', 'Silvertongue'].map(name => ({ name })), { licenseLevel: 10 })
    expect(codes(ok)).not.toContain('bond_master_req')
  })
  it('poderes de otro bond: hace falta tener dos propios y como máximo dos', () => {
    const titan = cat.bond('ktb-bond-titan').powers.find((x: any) => !x.veteran && !x.master).name
    expect(codes(withBond([{ name: 'Masquerade' }, { name: titan, origin: 'ktb-bond-titan' }]))).toContain('bond_foreign_req')
    const v = validatePilot(withBond([{ name: 'Masquerade' }, { name: 'Slip' }], { licenseLevel: 5 }), cat)
    expect(v.bond?.eligibility[`ktb-bond-titan|${titan}`]).toBeNull()
    expect(v.bond?.eligibility[`${H}|Silvertongue`]).toMatch(/four powers/)
  })
  it('exporta e importa en el formato BondController de COMP/CON', () => {
    const p = withBond([{ name: 'Masquerade' }])
    const out: any = exportPilot('3a3e6b40-4428-4dac-8a55-3dd7435c4af3', p, cat, 1, 1)
    expect(validatePilotExport(out)).toEqual({ valid: true, errors: [] })
    const b = out.data.bond
    expect(b).toMatchObject({ bondId: H, xp: 3, stress: 2, maxStress: 8, minorIdeal: 'I pretended to be someone else for a time.', bondAnswers: ['A high-tech stealth rig.', 'x'] })
    expect(b.data.id).toBe(H)
    expect(b.bondPowers[0]).toMatchObject({ name: 'Masquerade', origin: H, veteran: false })
    expect(b.burdens[0]).toMatchObject({ title: 'Deuda', segments: 4, progress: 1, gm_only: false })
    // sin la sección vtt: lectura del bloque de COMP/CON
    delete out.data.vtt
    expect(importPilot(out, cat).bond).toMatchObject({ bondId: H, xp: 3, powers: [{ name: 'Masquerade', origin: H }], burdens: [{ title: 'Deuda', progress: 1 }] })
  })
  it('la ficha muestra el bond', () => {
    const s = pilotSheet(withBond([{ name: 'Masquerade' }]), cat)
    expect(s.bond).toMatchObject({ name: 'The Harlequin', xp: 3, powers: [{ name: 'Masquerade' }] })
  })
})
