import { test } from '@playwright/test'
import { expect } from './helpers/expect'
import { columnasSinHuerfano } from '../src/components/evento/GrillaLogos'

/** B2: el reparto de logos nunca deja una casilla sola en la última fila (salvo 1 casilla en total). */
test('columnasSinHuerfano: sin huérfanos para 1 a 24 marcas, en móvil (3) y escritorio (4, 5, 6)', () => {
  for (const max of [3, 4, 5, 6]) {
    for (let n = 1; n <= 24; n++) {
      const c = columnasSinHuerfano(n, max)
      expect(c, `n=${n} max=${max}`).toBeGreaterThanOrEqual(1)
      if (n > 1) expect(n % c === 1 && n > c, `huérfano: n=${n} max=${max} c=${c}`).toBe(false)
    }
  }
})

test('columnasSinHuerfano: 4 → 2+2, 5 → 3+2, 6 → 3+3 en móvil; 10 → sin huérfano', () => {
  expect(columnasSinHuerfano(4, 3)).toBe(2)
  expect(columnasSinHuerfano(5, 3)).toBe(3)
  expect(columnasSinHuerfano(6, 3)).toBe(3)
  const c10 = columnasSinHuerfano(10, 3)
  expect(10 % c10).not.toBe(1)
})
