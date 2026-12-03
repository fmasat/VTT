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
