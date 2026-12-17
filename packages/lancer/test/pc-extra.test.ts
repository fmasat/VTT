import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { validatePilotExport } from '@vtt/schemas'
import { describe, expect, it } from 'vitest'
import { PcCatalog, buildPcCombatant, emptyPilot, exportPilot, importPilot, levelUp, loadDataset, normalizePilot, validatePilot, type MechData, type PilotData } from '../src'
import { DATA } from './helpers'

const storage = createSqliteStorage(':memory:')
storage.content.upsertMany(loadDataset(DATA))
const cat = new PcCatalog(storage.content)
const mech = (o: Partial<MechData> = {}): MechData => ({ id: 'mech-1', name: 'Raijin', frameId: 'mf_standard_pattern_i_everest', notes: '', weapons: [], systems: [], ...o })
const base = (o: Partial<PilotData> = {}): PilotData => normalizePilot({
  ...emptyPilot(), name: 'Oda', callsign: 'Oda', licenseLevel: 2, background: 'pbg_colonist',
  skills: ['sk_read_a_situation', 'sk_spot', 'sk_take_someone_out', 'sk_survive'].map(id => ({ id, rank: 1 })),
  talents: [{ id: 't_crack_shot', rank: 2 }, { id: 't_infiltrator', rank: 1 }, { id: 't_leader', rank: 1 }, { id: 't_ace', rank: 1 }],
  mechSkills: { hull: 2, agi: 1, sys: 1, eng: 0 }, licenses: [{ id: 'mf_raleigh', rank: 2 }], mechs: [mech()], ...o
})
const codes = (p: PilotData) => validatePilot(p, cat).issues.map(i => i.code)

describe('Subir de LL (p. 18)', () => {
  it('aplica trigger, mech skill, talento y licencia; lo no elegido queda pendiente', () => {
    const { pilot, notes } = levelUp(base(), { trigger: { id: 'sk_spot' }, mechSkill: 'eng', talent: 't_ace', license: 'mf_raleigh' }, cat)
    expect(pilot.licenseLevel).toBe(3)
    expect(pilot.skills.find(s => s.id === 'sk_spot')!.rank).toBe(2)
    expect(pilot.mechSkills.eng).toBe(1)
    expect(pilot.talents.find(t => t.id === 't_ace')!.rank).toBe(2)
    expect(pilot.licenses[0].rank).toBe(3)
    expect(notes).toHaveLength(4)
    expect(codes(pilot)).toContain('coreBonuses_left') // LL3: el core bonus queda por elegir
  })
  it('reasigna todos los rangos de un talento a otro, y el core bonus solo en LL múltiplo de 3', () => {
    const { pilot } = levelUp(base(), { realloc: { kind: 'talent', from: 't_crack_shot', to: 't_gunslinger' } }, cat)
    expect(pilot.talents.find(t => t.id === 't_crack_shot')).toBeUndefined()
    expect(pilot.talents.find(t => t.id === 't_gunslinger')!.rank).toBe(2)
    expect(() => levelUp(base({ licenseLevel: 3 }), { coreBonus: 'cb_auto_stabilizing_hardpoints' }, cat)).toThrow(/LL4/)
    expect(() => levelUp(base({ talents: [{ id: 't_crack_shot', rank: 2 }, { id: 't_infiltrator', rank: 2 }] }), { realloc: { kind: 'talent', from: 't_crack_shot', to: 't_infiltrator' } }, cat)).toThrow(/No entran/)
  })
})

describe('Loadouts por mecha', () => {
  const two = () => base({ mechs: [mech({ loadoutName: 'Asalto', weapons: [{ mount: 'm0', slot: 0, id: 'mw_assault_rifle' }], loadouts: [{ id: 'l2', name: 'Melee', weapons: [{ mount: 'm0', slot: 0, id: 'mw_tactical_melee_weapon' }], systems: ['ms_eva_module'] }] })] })
  it('exporta todos los loadouts a COMP/CON y los vuelve a leer', () => {
    const out: any = exportPilot('3a3e6b40-4428-4dac-8a55-3dd7435c4af3', two(), cat, 1, 1)
    expect(validatePilotExport(out)).toEqual({ valid: true, errors: [] })
    const ls = out.data.mechs[0].loadouts
    expect(ls.map((l: any) => l.name)).toEqual(['Asalto', 'Melee'])
    expect(ls[1].mounts[0].slots[0].weapon.id).toBe('mw_tactical_melee_weapon')
    delete out.data.vtt
    out.data.mechs[0].active_loadout_index = 1
    const m = importPilot(out, cat).mechs[0]
    expect(m.loadoutName).toBe('Melee'); expect(m.weapons[0].id).toBe('mw_tactical_melee_weapon'); expect(m.systems).toEqual(['ms_eva_module'])
    expect(m.loadouts?.map(l => l.name)).toEqual(['Asalto'])
  })
  it('un loadout guardado con errores solo avisa', () => {
    const p = base({ mechs: [mech({ loadouts: [{ id: 'l2', name: 'Prohibido', weapons: [{ mount: 'm0', slot: 0, id: 'mw_anti_materiel_rifle' }], systems: [] }] })] })
    const v = validatePilot(p, cat)
    const iss = v.issues.find(i => i.code.startsWith('loadout_'))
    expect(iss?.level).toBe('warning'); expect(iss?.message).toMatch(/Prohibido/)
  })
})

describe('Mods de arma en combate', () => {
  it('NANOCOMPOSITE ADAPTATION suma SMART y SEEKING al arma (p. 194)', () => {
    const p = base({ mechs: [mech({ weapons: [{ mount: 'm0', slot: 0, id: 'mw_assault_rifle', modId: 'wm_nanocomposite_adaptation' } as any] })] })
    const w = buildPcCombatant('p1', p, cat, null).weapons.find(x => x.id === 'mw_assault_rifle')!
    expect(w.tags.map(t => t.id)).toEqual(expect.arrayContaining(['tg_smart', 'tg_seeking']))
  })
})

describe('Prototype Weapon (Engineer)', () => {
  const eng = (config?: any) => base({ licenses: [{ id: 'mf_engineer', rank: 3 }], mechs: [mech({ frameId: 'mf_standard_pattern_i_everest', weapons: [{ mount: 'm0', slot: 0, id: 'mw_prototype_2', damageType: 'Energy', ...(config ? { config } : {}) }] })] })
  it('pide tipo de arma, usos tirados y dos mejoras', () => {
    expect(codes(eng())).toEqual(expect.arrayContaining(['weapon_type', 'weapon_uses', 'weapon_tweaks']))
    const ok = codes(eng({ weaponType: 'Cannon', maxUses: 6, tweaks: ['optics', 'computer'] }))
    expect(ok).not.toContain('weapon_type'); expect(ok).not.toContain('weapon_uses'); expect(ok).not.toContain('weapon_tweaks')
    expect(codes(eng({ tweaks: ['optics', 'computer', 'shielding'] }))).toContain('weapon_tweaks_over')
  })
  it('en combate usa el tipo, el alcance, los usos y las mejoras elegidas', () => {
    const c = buildPcCombatant('p1', eng({ weaponType: 'Melee', maxUses: 7, tweaks: ['optics', 'computer'] }), cat, null)
    const w = c.weapons.find(x => x.id === 'mw_prototype_2')!
    expect(w.wtype).toBe('Melee'); expect(w.range).toEqual([{ type: 'Threat', val: 1 }])
    expect(w.maxUses).toBe(7); expect(w.accuracy).toBe(1); expect(w.tags.some(t => t.id === 'tg_smart')).toBe(true)
    expect(w.damage[0].type).toBe('Energy')
  })
})
