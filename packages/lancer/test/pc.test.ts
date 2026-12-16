import { createSqliteStorage } from '@vtt/adapter-sqlite'
import { validatePilotExport } from '@vtt/schemas'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PcCatalog, emptyPilot, exportPilot, importPilot, loadDataset, progression, validatePilot, type MechData, type PilotData } from '../src'
import { DATA } from './helpers'

const storage = createSqliteStorage(':memory:')
storage.content.upsertMany(loadDataset(DATA))
const cat = new PcCatalog(storage.content)

const mech = (o: Partial<MechData> = {}): MechData => ({ id: 'mech-1', name: 'Raijin', frameId: 'mf_standard_pattern_i_everest', notes: '', weapons: [], systems: [], ...o })

/** Taro Oda en LL0 (Core Rulebook p. 36). */
function oda(): PilotData {
  return {
    ...emptyPilot(), name: 'Taro Oda', callsign: 'Oda', licenseLevel: 0, background: 'pbg_colonist',
    skills: ['sk_read_a_situation', 'sk_spot', 'sk_take_someone_out', 'sk_survive'].map(id => ({ id, rank: 1 })),
    talents: ['t_crack_shot', 't_infiltrator', 't_leader'].map(id => ({ id, rank: 1 })),
    mechSkills: { hull: 2, agi: 0, sys: 0, eng: 0 },
    loadout: { armor: ['pg_light_hardsuit'], weapons: [{ id: 'pg_medium_signature', damageType: 'Kinetic' }], gear: ['pg_extra_rations'] },
    mechs: [mech({
      weapons: [{ mount: 'm0', slot: 0, id: 'mw_assault_rifle' }, { mount: 'm1', slot: 0, id: 'mw_tactical_knife' }, { mount: 'm1', slot: 1, id: 'mw_tactical_knife' }, { mount: 'm2', slot: 0, id: 'mw_anti_materiel_rifle' }],
      systems: ['ms_pattern_b_hex_charges', 'ms_rapid_burst_jump_jet_system', 'ms_type_3_projected_shield']
    })]
  }
}

describe('contenido de PJ importado', () => {
  it('carga frames, armas, sistemas, talentos y core bonuses de las cuatro fuentes', () => {
    const c = cat.counts()
    expect(c.frame).toBe(29 + 6 + 5 + 4 + 1 + 4) // core + Long Rim + Wallflower + KTB + Solstice Rain + variantes de Enhanced Combat
    expect(c.talent).toBe(29 + 2 + 1 + 2 + 2)
    expect(c.core_bonus).toBe(30)
    expect(c.skill).toBe(22)
    expect(c.reserve).toBe(100 + 40 + 10 + 10)
    expect(cat.licenses().length).toBeGreaterThan(30)
  })
  it('las estadísticas coinciden con el PDF (Everest p. 118, Raleigh p. 144)', () => {
    expect(cat.frame('mf_standard_pattern_i_everest').stats).toMatchObject({ hp: 10, evasion: 8, edef: 8, heatcap: 6, repcap: 5, sensor_range: 10, sp: 6, speed: 4, armor: 0 })
    expect(cat.frame('mf_raleigh').stats).toMatchObject({ hp: 10, armor: 1, repcap: 5, evasion: 8, speed: 4, edef: 7, tech_attack: -1, sp: 5, heatcap: 5, sensor_range: 10, save: 10 })
  })
  it('convierte los frames variantes de Enhanced Combat y los asocia a la licencia del frame base', () => {
    const f = cat.frame('encombat_variantframe_ha_habsburg')
    expect(f).toMatchObject({ name: 'Habsburg', license_id: 'mf_saladin', license_level: 2, variant: 'Saladin', mounts: ['Main'] })
    expect(cat.license('mf_saladin')!.ranks[2].map(x => x.id)).toContain('encombat_variantframe_ha_habsburg')
  })
})

describe('reglas de creación (Core Rulebook, sección 1)', () => {
  it('tabla de niveles p. 19', () => {
    expect(progression(0)).toEqual({ grit: 0, mechSkillPoints: 2, licenseRanks: 0, talentRanks: 3, coreBonuses: 0, triggerPoints: 8 })
    expect(progression(5)).toEqual({ grit: 3, mechSkillPoints: 7, licenseRanks: 5, talentRanks: 8, coreBonuses: 1, triggerPoints: 18 })
    expect(progression(12)).toEqual({ grit: 6, mechSkillPoints: 14, licenseRanks: 12, talentRanks: 15, coreBonuses: 4, triggerPoints: 32 })
  })
  it('Taro Oda LL0 es válido y su Everest coincide con el ejemplo del libro (p. 36)', () => {
    const v = validatePilot(oda(), cat)
    expect(v.issues.filter(i => i.level === 'error')).toEqual([])
    expect(v.valid).toBe(true)
    const m = v.mechs[0]
    expect(m.stats).toMatchObject({ hp: 14, repcap: 6, evasion: 8, speed: 4, heatcap: 6, sensor_range: 10, armor: 0, edef: 8, size: 1, tech_attack: 0, sp: 6 })
    expect(m.sp).toEqual({ used: 6, total: 6 })
    expect(v.pilot).toMatchObject({ hp: 6 + 3, evasion: 10, edef: 10, speed: 4, size: 0.5 }) // Light Hardsuit: +3 HP (p. 110)
  })
  it('Taro Oda LL3 con Raleigh: se sigue el bloque del frame (p. 144), no los totales del ejemplo (p. 37)', () => {
    const p = oda(); p.licenseLevel = 3
    p.skills = [{ id: 'sk_read_a_situation', rank: 3 }, { id: 'sk_spot', rank: 1 }, { id: 'sk_take_someone_out', rank: 2 }, { id: 'sk_survive', rank: 1 }]
    p.mechSkills.hull = 5
    p.talents = [{ id: 't_crack_shot', rank: 2 }, { id: 't_infiltrator', rank: 1 }, { id: 't_leader', rank: 3 }]
    p.licenses = [{ id: 'mf_raleigh', rank: 3 }]
    p.coreBonuses = ['cb_reinforced_frame']
    p.loadout.gear.push('pg_extra_rations')
    p.mechs = [mech({ frameId: 'mf_raleigh',
      weapons: [{ mount: 'm0', slot: 0, id: 'mw_hand_cannon' }, { mount: 'm0', slot: 1, id: 'mw_hand_cannon' }, { mount: 'm1', slot: 0, id: 'mw_assault_rifle' }, { mount: 'm2', slot: 0, id: 'mw_anti_materiel_rifle' }],
      systems: ['ms_pattern_b_hex_charges', 'ms_type_3_projected_shield', 'ms_personalizations', 'ms_rapid_burst_jump_jet_system'] })]
    const v = validatePilot(p, cat)
    expect(v.issues.filter(i => i.level === 'error')).toEqual([])
    const m = v.mechs[0]
    // El ejemplo dice HP 28, Repair Cap 6, E-Def 8 y Tech Attack 0: no cuadra con el bloque del Raleigh ni con sus propios sumandos.
    expect(m.stats).toMatchObject({ hp: 10 + 5 + 10 + 2 + 2, repcap: 5 + 2, edef: 7, tech_attack: -1, sp: 7, heatcap: 5, armor: 1 })
    expect(m.sp).toEqual({ used: 7, total: 7 })
    expect(m.mounts.some((x: any) => x.type === 'Integrated' && x.integratedId === 'mw_raleigh_integrated')).toBe(true)
  })
  it('detecta puntos sin asignar y excesos', () => {
    const p = oda(); p.licenseLevel = 1
    let v = validatePilot(p, cat)
    expect(v.valid).toBe(true); expect(v.complete).toBe(false)
    expect(v.issues.map(i => i.code)).toEqual(expect.arrayContaining(['triggers_left', 'mechSkills_left', 'talents_left', 'licenses_left']))
    p.licenseLevel = 0; p.mechSkills.hull = 3; p.talents.push({ id: 't_ace', rank: 1 })
    v = validatePilot(p, cat)
    expect(v.valid).toBe(false)
    expect(v.issues.map(i => i.code)).toEqual(expect.arrayContaining(['mechSkills_over', 'talents_over']))
  })
  it('licencias: el equipo exige el rango y el frame el rango II', () => {
    const p = oda(); p.licenseLevel = 1; p.licenses = [{ id: 'mf_raleigh', rank: 1 }]
    p.mechs[0].weapons[1] = { mount: 'm1', slot: 0, id: 'mw_hand_cannon' }
    p.mechs[0].weapons.splice(2, 1)
    expect(validatePilot(p, cat).issues.filter(i => i.level === 'error')).toEqual([])
    p.mechs[0].frameId = 'mf_raleigh'
    const codes = validatePilot(p, cat).issues.map(i => i.code)
    expect(codes).toContain('frame_unlicensed')
  })
  it('core bonuses: GMS libres; de otro fabricante exigen 3 rangos por bonus (p. 34)', () => {
    const p = oda(); p.licenseLevel = 3; p.licenses = [{ id: 'mf_raleigh', rank: 2 }, { id: 'mf_drake', rank: 1 }]
    p.coreBonuses = ['cb_reinforced_frame']
    expect(validatePilot(p, cat).issues.some(i => i.code === 'cb_requirement')).toBe(false)
    p.licenses = [{ id: 'mf_raleigh', rank: 2 }, { id: 'mf_metalmark', rank: 1 }]
    expect(validatePilot(p, cat).issues.some(i => i.code === 'cb_requirement')).toBe(true)
    p.coreBonuses = ['cb_improved_armament']
    expect(validatePilot(p, cat).issues.some(i => i.code === 'cb_requirement')).toBe(false)
  })
  it('montajes: tamaños, Flex, superpesadas y core bonuses de montaje (p. 32 y 119)', () => {
    const p = oda()
    // Main en un Flex con una Aux: inválido
    p.mechs[0].weapons = [{ mount: 'm1', slot: 0, id: 'mw_assault_rifle' }, { mount: 'm1', slot: 1, id: 'mw_tactical_knife' }]
    expect(validatePilot(p, cat).issues.some(i => i.code === 'mount_fit')).toBe(true)
    // Heavy en un Main: inválido
    p.mechs[0].weapons = [{ mount: 'm0', slot: 0, id: 'mw_anti_materiel_rifle' }]
    expect(validatePilot(p, cat).issues.some(i => i.code === 'mount_fit')).toBe(true)
    // Superpesada GMS sin montaje adicional: inválido; con el Main libre bloqueado: válido
    p.mechs[0].weapons = [{ mount: 'm2', slot: 0, id: 'mw_cyclone_pulse_rifle' }]
    expect(validatePilot(p, cat).issues.some(i => i.code === 'superheavy_partner')).toBe(true)
    p.mechs[0].weapons = [{ mount: 'm2', slot: 0, id: 'mw_cyclone_pulse_rifle', lockMount: 'm0' }]
    expect(validatePilot(p, cat).issues.filter(i => i.level === 'error' && i.code.startsWith('super'))).toEqual([])
    // Improved Armament: el Goblin (1 montaje) gana un Flex; Integrated Weapon agrega un Aux integrado
    const q = oda(); q.licenseLevel = 6; q.coreBonuses = ['cb_improved_armament', 'cb_integrated_weapon']
    q.mechs = [mech({ frameId: 'mf_standard_pattern_i_everest' })]
    const m = validatePilot(q, cat).mechs[0]
    expect(m.mounts.map((x: any) => x.key)).toEqual(['m0', 'm1', 'm2', 'iw']) // Everest ya tiene 3: no gana Flex
    q.licenses = [{ id: 'mf_goblin', rank: 2 }]; q.mechs = [mech({ frameId: 'mf_goblin' })]
    expect(validatePilot(q, cat).mechs[0].mounts.map((x: any) => `${x.key}:${x.type}`)).toEqual(['m0:Flex', 'ia:Flex', 'iw:Aux'])
  })
  it('variantes de Enhanced Combat: rango II del frame base y excluyentes con él', () => {
    const p = oda(); p.licenseLevel = 2; p.licenses = [{ id: 'mf_saladin', rank: 2 }]
    p.mechs = [mech({ frameId: 'encombat_variantframe_ha_habsburg' })]
    expect(validatePilot(p, cat).issues.filter(i => i.level === 'error')).toEqual([])
    p.mechs.push(mech({ id: 'mech-2', frameId: 'mf_saladin' }))
    expect(validatePilot(p, cat).issues.some(i => i.code === 'variant_exclusive')).toBe(true)
  })
  it('SP, Unique y daño variable', () => {
    const p = oda(); p.mechs[0].systems.push('ms_personalizations', 'ms_personalizations')
    const codes = validatePilot(p, cat).issues.map(i => i.code)
    expect(codes).toEqual(expect.arrayContaining(['sp_exceeded', 'unique']))
  })
  it('armaduras de piloto reemplazan evasión y velocidad; GRIT suma HP', () => {
    const p = oda(); p.licenseLevel = 4; p.loadout.armor = ['pg_heavy_hardsuit']
    const s = validatePilot(p, cat).pilot
    expect(s).toMatchObject({ evasion: 6, edef: 8, speed: 3, hp: 6 + 2 + 3, armor: 2 }) // tabla p. 110
  })
})

describe('exportación e importación de pilotos', () => {
  it('el ejemplo del usuario cumple el esquema derivado', () => {
    const ex = JSON.parse(readFileSync(new URL('../../schemas/fixtures/pilot.example.json', import.meta.url), 'utf8'))
    expect(validatePilotExport(ex)).toEqual({ valid: true, errors: [] })
  })
  it('exporta un piloto válido según el esquema y lo reimporta sin pérdida', () => {
    const p = oda()
    const out = exportPilot('3a3e6b40-4428-4dac-8a55-3dd7435c4af3', p, cat, 1, 1)
    expect(validatePilotExport(out)).toEqual({ valid: true, errors: [] })
    expect(out.data.mechSkills).toEqual([2, 0, 0, 0])
    expect(out.data.mechs[0].loadouts[0].mounts.map((m: any) => m.mount_type)).toEqual(['Main', 'Flex', 'Heavy'])
    expect(out.data.mechs[0].loadouts[0].mounts[1].extra[0].weapon?.id).toBe('mw_tactical_knife')
    expect(importPilot(JSON.parse(JSON.stringify(out)), cat)).toEqual(JSON.parse(JSON.stringify(p)))
  })
  it('importa el ejemplo de COMP/CON sin la sección vtt', () => {
    const ex = JSON.parse(readFileSync(new URL('../../schemas/fixtures/pilot.example.json', import.meta.url), 'utf8'))
    const p = importPilot(ex, cat)
    expect(p).toMatchObject({ name: 'Jack Black', callsign: 'Trumpet', licenseLevel: 0, background: 'pbg_celebrity', mechSkills: { hull: 0, agi: 2, sys: 0, eng: 0 } })
    expect(p.mechs[0].frameId).toBe('mf_standard_pattern_i_everest')
    expect(p.mechs[0].weapons.map(w => w.id)).toContain('mw_assault_rifle')
    expect(validatePilot(p, cat).mechs[0].stats.evasion).toBe(10)
  })
})

describe('compatibilidad con COMP/CON 3 (formato verificado contra su código)', () => {
  function full(): PilotData {
    const p = oda(); p.licenseLevel = 6
    p.skills = [{ id: 'sk_spot', rank: 3 }, { id: 'custom_cocinar', rank: 2, custom: { name: 'Cocinar', description: 'Cocina de campaña' } }, { id: 'sk_survive', rank: 3 }, { id: 'sk_read_a_situation', rank: 2 }]
    p.talents = [{ id: 't_crack_shot', rank: 3 }, { id: 't_infiltrator', rank: 3 }, { id: 't_leader', rank: 3 }]
    p.mechSkills = { hull: 2, agi: 2, sys: 2, eng: 2 }
    p.licenses = [{ id: 'mf_drake', rank: 3 }, { id: 'mf_kobold', rank: 3 }]
    p.coreBonuses = ['cb_mount_retrofitting', 'cb_auto_stabilizing_hardpoints']
    p.reserves = ['reserve_sp', 'encombat_reserve_001_kinetic_bombardment']
    p.mechs = [mech({ frameId: 'mf_drake', retrofitMount: 'm0', stabilizedMount: 'm2',
      weapons: [{ mount: 'm2', slot: 0, id: 'mw_leviathan_heavy_assault_cannon', lockMount: 'm0' }],
      systems: ['ms_type_3_projected_shield'] })]
    return p
  }
  it('core bonuses como datos, skills propios con nombre, licencias con stub, reservas planas y brews de LCP', () => {
    const out: any = exportPilot('11111111-2222-4333-8444-555555555555', full(), cat, 1, 1)
    expect(validatePilotExport(out)).toEqual({ valid: true, errors: [] })
    expect(validatePilot(full(), cat).issues.filter(i => i.level === 'error')).toEqual([])
    const d = out.data
    expect(d.core_bonuses.map((c: any) => c.id)).toEqual(['cb_mount_retrofitting', 'cb_auto_stabilizing_hardpoints'])
    expect(d.skills.find((s: any) => s.custom)).toEqual({ id: 'Cocinar', rank: 2, custom: true, custom_desc: 'Cocina de campaña', custom_detail: 'Cocina de campaña' })
    expect(d.licenses[1]).toMatchObject({ id: 'mf_kobold', rank: 3, stub: { id: 'mf_kobold', name: 'Kobold', source: 'HORUS' } })
    expect(d.licenses[1].stub.brew.LcpId).toBe('eK3m5/lSUgllpz12ZjWcfL/TC2c=') // base64(SHA-1("Massif Press/Lancer Long Rim Data"))
    expect(d.reserves[0]).toMatchObject({ id: 'reserve_sp', type: 'Bonus', used: false })
    expect(d.reserves[1]).toMatchObject({ id: 'encombat_reserve_001_kinetic_bombardment', type: 'Tactical', consumable: true })
    // Drake (Main, Main, Heavy): retrofit conserva mount_type y cambia ranuras; la superpesada en el Heavy bloquea el otro montaje
    const mounts = d.mechs[0].loadouts[0].mounts
    expect(mounts[0]).toMatchObject({ mount_type: 'Main', lock: true, slots: [{ size: 'Main', weapon: null }, { size: 'Auxiliary', weapon: null }] })
    expect(mounts[0].bonus_effects[0].id).toBe('cb_mount_retrofitting')
    expect(mounts[2].bonus_effects[0].id).toBe('cb_auto_stabilizing_hardpoints')
    expect(mounts[2].slots[0].weapon.id).toBe('mw_leviathan_heavy_assault_cannon')
    expect(d.mechs[0].loadouts[0].integratedMounts).toEqual([])
    expect(d.brews).toEqual([])
  })
  it('lee el formato de COMP/CON sin la sección vtt y recupera todo', () => {
    const p = full()
    const out: any = JSON.parse(JSON.stringify(exportPilot('11111111-2222-4333-8444-555555555555', p, cat, 1, 1)))
    delete out.data.vtt
    const back = importPilot(out, cat)
    expect(back.coreBonuses).toEqual(p.coreBonuses)
    expect(back.skills.find(s => s.custom)?.custom?.name).toBe('Cocinar')
    expect(back.reserves).toEqual(p.reserves)
    expect(back.mechs[0]).toMatchObject({ retrofitMount: 'm0', stabilizedMount: 'm2', weapons: [{ mount: 'm2', slot: 0, id: 'mw_leviathan_heavy_assault_cannon', lockMount: 'm0' }] })
    expect(back.licenses).toEqual(p.licenses)
    // integrados del core system y LCP con brew
    const q = oda(); q.licenseLevel = 2; q.licenses = [{ id: 'mf_raleigh', rank: 2 }]; q.mechs = [mech({ frameId: 'mf_raleigh' })]
    q.loadout.weapons = [{ id: 'pg_medium_signature', damageType: 'Energy' }]
    const o2: any = exportPilot('id2', q, cat, 1, 1)
    expect(o2.data.mechs[0].loadouts[0].integratedMounts[0].weapon.id).toBe('mw_raleigh_integrated')
    expect(o2.data.loadouts[0].weapons[0].customDamageType).toBe('Energy')
    delete o2.data.vtt
    expect(importPilot(JSON.parse(JSON.stringify(o2)), cat).loadout.weapons[0].damageType).toBe('Energy')
  })
  it('rechaza pilotos v2 y archivos que no son pilotos', () => {
    expect(() => importPilot({ callsign: 'X', mechs: [] }, cat)).toThrow(/v2/)
    expect(() => importPilot({ EXPORT_TYPE: 'Save Npc', data: {} }, cat)).toThrow()
  })
})

describe('descripción abreviada de equipo y armas', () => {
  const brief = (kind: 'pilot_gear' | 'mech_weapon', id: string) => (cat.listSummaries(kind) as any[]).find(x => x.id === id)?.brief
  it('armadura de piloto: Ar, Hp, EDef, Ev, S', () => expect(brief('pilot_gear', 'pg_assault_hardsuit')).toBe('Ar1, Hp+3, EDef 8, Ev8, S4'))
  it('arma de piloto: alcance y daño', () => expect(brief('pilot_gear', 'pg_medium_a_c')).toBe('Threat 1, 2 Kinetic'))
  it('arma de mecha: alcance, daño y tags', () => expect(brief('mech_weapon', 'mw_assault_rifle')).toBe('Range 10, 1d6 Kinetic, Reliable 2'))
})

describe('armas integradas de frame', () => {
  it('no aparecen como disponibles (ni como GMS) y montarlas es error', async () => {
    const { availableItems } = await import('../src/pc/rules')
    const p = oda()
    const av = availableItems(p, cat).mech_weapon
    for (const id of ['mw_sherman_integrated', 'mw_raleigh_integrated', 'mw_emperor_integrated']) expect(av).not.toContain(id)
    expect(av).toContain('mw_assault_rifle')
    p.mechs[0].weapons[0] = { mount: 'm0', slot: 0, id: 'mw_raleigh_integrated' }
    expect(validatePilot(p, cat).issues.map(i => i.code)).toContain('weapon_unlicensed')
  })
})
