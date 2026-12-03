import { describe, expect, it } from 'vitest'
import { catalog } from './helpers'

const cat = catalog()

describe('entornos', () => {
  it('carga los 20 entornos del Core (pp. 278-279) y los 20 de Enhanced Combat', () => {
    const list = cat.listEnvironments()
    const core = list.filter(x => x.book === 'Lancer Core Rulebook')
    expect(core).toHaveLength(20)
    expect(core.map(x => x.number).sort((a: any, b: any) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    expect(list.filter(x => x.source === 'encounter_content')).toHaveLength(20)
    const molten: any = cat.getEnvironment('env_moltenworld')
    expect(molten.source.printed_pages).toBe('278')
    expect(molten.special_rules).toContain('5 Energy Damage (AP) and 3 Heat')
    expect((cat.getEnvironment('env_holyworld') as any).source.printed_pages).toBe('279')
  })
  it('resuelve ids viejos guardados por nombre', () => {
    expect(cat.resolveEnvironmentId('Extreme Cold')).toBe('env_extremecold')
    expect(cat.resolveEnvironmentId('env_extremecold')).toBe('env_extremecold')
    expect(cat.resolveEnvironmentId('No existe')).toBeUndefined()
    expect((cat.getEnvironment('Extreme Cold') as any).special_rules).toContain('Resistance to Heat')
  })
})

describe('páginas del Core en el compendio', async () => {
  const { createSqliteStorage } = await import('@vtt/adapter-sqlite')
  const { PcCatalog, loadDataset } = await import('../src')
  const { DATA } = await import('./helpers')
  const st = createSqliteStorage(':memory:'); st.content.upsertMany(loadDataset(DATA))
  const pc = new PcCatalog(st.content)
  it('frames, licencias, talentos, core bonuses y equipo tienen su página impresa', () => {
    expect(pc.page('frame', 'mf_standard_pattern_i_everest')?.page).toBe('122')
    expect(pc.page('mech_weapon', 'mw_kinetic_hammer')?.page).toBe('147')   // Raleigh licencia III
    expect(pc.page('mech_system', 'ms_turret_drones')?.page).toBe('121')    // GMS
    expect(pc.page('talent', 't_engineer')?.page).toBe('94')
    expect(pc.page('core_bonus', 'cb_reinforced_frame')?.page).toBe('127')
    expect(pc.page('pilot_gear', 'pg_patch')?.page).toBe('112')
    expect(pc.page('frame', 'mf_kidd')).toBeNull() // fuera del Core: sin página
  })
})
