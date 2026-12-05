import { test, expect } from '@playwright/test'
import { generoCoincide, normalizarGenero } from '../src/lib/genero'

test('normalizarGenero tolera mayúsculas, tildes y espacios; lo desconocido es null', () => {
  expect(['Niños', 'NIÑOS', 'ninos', ' Hombre ', 'MUJER', 'Unisex'].map(normalizarGenero)).toEqual(['ninos', 'ninos', 'ninos', 'hombre', 'mujer', 'unisex'])
  expect(['', 'niñas', 'dama', 'hombres'].map(normalizarGenero)).toEqual([null, null, null, null])
})

test('generoCoincide: unisex entra en hombre y mujer, nunca en niños; sin clasificar no entra en ninguno', () => {
  const caben = (g: string | null) => (['hombre', 'mujer', 'ninos'] as const).filter(f => generoCoincide(g, f))
  expect(caben('hombre')).toEqual(['hombre'])
  expect(caben('mujer')).toEqual(['mujer'])
  expect(caben('unisex')).toEqual(['hombre', 'mujer'])
  expect(caben('ninos')).toEqual(['ninos'])
  expect(caben(null)).toEqual([])
})
