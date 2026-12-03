import { describe, expect, it } from 'vitest'
import { buildTranslationMap, translateDeep, translateText } from '../src'

describe('traducción de contenido por cadenas', () => {
  const map = buildTranslationMap({
    _meta: 'ignorado' as any,
    'Deal {6/8/10} Kinetic damage.': 'Inflige {6/8/10} de daño Kinetic.',
    'Gain <b>Overshield</b> 2.': 'Ganá <b>Overshield</b> 2.',
    'Line one.': 'Línea uno.',
  })
  it('coincidencia exacta, con espacios normalizados', () => {
    expect(translateText('Deal  {6/8/10} Kinetic damage. ', map)).toBe('Inflige {6/8/10} de daño Kinetic.')
    expect(translateText('Sin traducción', map)).toBe('Sin traducción')
  })
  it('variantes ya resueltas por tier y sin HTML', () => {
    expect(translateText('Deal 8 Kinetic damage.', map)).toBe('Inflige 8 de daño Kinetic.')
    expect(translateText('Gain Overshield 2.', map)).toBe('Ganá Overshield 2.')
  })
  it('línea por línea si el texto entero no coincide', () => {
    expect(translateText('Line one.\nOther', map)).toBe('Línea uno.\nOther')
  })
  it('recorre el JSON sin tocar identificadores ni nombres sin traducción', () => {
    const v = { id: 'Line one.', name: 'Kinetic Hammer', effect: 'Line one.', list: [{ detail: 'Deal 6 Kinetic damage.' }] }
    expect(translateDeep(v, map)).toEqual({ id: 'Line one.', name: 'Kinetic Hammer', effect: 'Línea uno.', list: [{ detail: 'Inflige 6 de daño Kinetic.' }] })
    expect(v.effect).toBe('Line one.') // no muta el original
  })
})

describe('mensajes que citan contenido', () => {
  it('traduce el texto citado después de ": "', () => {
    const map = buildTranslationMap({ 'Target is knocked Prone.': 'El objetivo queda Prone.' })
    expect(translateText('On hit (Hammer): Target is knocked Prone.', map)).toBe('On hit (Hammer): El objetivo queda Prone.')
  })
})
