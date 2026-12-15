// Prueba unitaria de la normalización y el emparejamiento de scripts/_carta_fotos.ts (sin DB ni disco).
// Correr: npx ts-node --project tests/tsconfig.json tests/carta-fotos-match.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizar, leerArchivo, similitud, emparejar, type ProductoCarta } from '../scripts/_carta_fotos_match'

const NOMBRES = [
  'Aurelio Burger', 'Aurelio 2.0 Burger', 'Baconise Doble', 'Baconise Triple', '4to Piso', 'Beef Burger',
  'Cabra Miel', 'Carbonara', 'Cheez Burger Clásica Americana', 'Diavola', 'Doble Burger Extra Cheese',
  'Frenchie Burger', 'La Matatan', 'La Vieja', 'Lua Burguer', 'Mixta', 'Oklahoma', 'Pollo Asado',
  'Pollo Crispy', 'Pulled Pork', 'Punta Burger', 'Sea Food Burger', 'Smash Burger', 'T-Burger', 'Triple X', 'Blue Cheese',
]
const PRODUCTOS: ProductoCarta[] = NOMBRES.map((name, i) => ({ id: 1000 + i, name, price: 10 }))
const id = (name: string): number => PRODUCTOS.find(p => p.name === name)?.id ?? -1

test('normalizar: acentos, mayúsculas, signos y "4 to"', () => {
  assert.equal(normalizar('Cheez Burger Clásica Americana'), 'cheez burger clasica americana')
  assert.equal(normalizar('4 to Piso'), '4to piso')
  assert.equal(normalizar('4to Piso'), '4to piso')
  assert.equal(normalizar('  T-Burger '), 't burger')
  assert.equal(normalizar('Tequeños de Queso Ración x6'), 'tequenos de queso racion x6')
  assert.equal(normalizar('Aurelio 2.0 Burger'), 'aurelio 2 0 burger')
})

test('leerArchivo: quita sufijos y lee precios', () => {
  assert.deepEqual(leerArchivo('4 to Piso - REF 19.jpg'), { archivo: '4 to Piso - REF 19.jpg', base: '4 to Piso', precios: [19], variantes: [] })
  assert.deepEqual(leerArchivo('Ciabatta Clásica - REF 22-28-30.jpg').precios, [22, 28, 30])
  assert.deepEqual(leerArchivo('Papas Fritas o Air Fryer - REF 3.5.jpg').precios, [3.5])
  assert.equal(leerArchivo('Diavola - menu.jpg').base, 'Diavola')
  assert.deepEqual(leerArchivo('Diavola - menu.jpg').precios, [])
  const b = leerArchivo('Baconise - Doble Ref 12 y Triple Ref 16.jpg')
  assert.equal(b.base, 'Baconise')
  assert.deepEqual(b.variantes, [{ etiqueta: 'Doble', precio: 12 }, { etiqueta: 'Triple', precio: 16 }])
  assert.deepEqual(b.precios, [12, 16])
  // Sin sufijo reconocido: el nombre queda entero
  assert.equal(leerArchivo('Fiesta y Parque Infantil Info.jpg').base, 'Fiesta y Parque Infantil Info')
})

test('similitud: idénticos = 1, umbral 0.85', () => {
  assert.equal(similitud('mixta', 'mixta'), 1)
  assert.ok(similitud('lua burger', 'lua burguer') >= 0.85)
  assert.ok(similitud('aurelio burger', 'aurelio 2 0 burger') < 0.85)
})

test('emparejar: exacto, "4 to" y acentos', () => {
  const r = emparejar(['4 to Piso - REF 19.jpg', 'Cheez Burger Clasica Americana - REF 10.jpg'], PRODUCTOS)
  assert.equal(r.sinAsignar.length, 0)
  assert.deepEqual(r.asignaciones.map(a => [a.producto.id, a.motivo]), [[id('4to Piso'), 'exacto'], [id('Cheez Burger Clásica Americana'), 'exacto']])
  assert.equal(r.asignaciones[0].precioDifiere, true) // BD 10 vs archivo 19
  assert.equal(r.asignaciones[1].precioDifiere, false)
})

test('emparejar: variantes que son productos separados van a cada uno', () => {
  const r = emparejar(['Baconise - Doble Ref 12 y Triple Ref 16.jpg'], PRODUCTOS)
  assert.deepEqual(r.asignaciones.map(a => [a.producto.id, a.motivo, a.precioArchivo]), [
    [id('Baconise Doble'), 'variante', [12]],
    [id('Baconise Triple'), 'variante', [16]],
  ])
})

test('emparejar: variantes incompletas en la BD no asignan nada', () => {
  const r = emparejar(['Baconise - Doble Ref 12 y Triple Ref 16.jpg'], PRODUCTOS.filter(p => p.name !== 'Baconise Triple'))
  assert.equal(r.asignaciones.length, 0)
  assert.match(r.sinAsignar[0].motivo, /variantes incompletas/)
})

test('emparejar: parecido ≥ 0.85 asigna; Aurelio 2.0 no se confunde con Aurelio', () => {
  const r = emparejar(['Lua Burger - REF 11.jpg', 'Aurelio 2.0 Burger.jpg', 'Aurelio Burger.jpg'], PRODUCTOS)
  assert.deepEqual(r.asignaciones.map(a => [a.producto.name, a.motivo]), [
    ['Lua Burguer', 'similar'], ['Aurelio 2.0 Burger', 'exacto'], ['Aurelio Burger', 'exacto'],
  ])
})

test('emparejar: ambiguo y nombre repetido NO asignan', () => {
  const dos: ProductoCarta[] = [{ id: 1, name: 'Pollo Asadoo', price: 1 }, { id: 2, name: 'Pollo Asadx', price: 1 }]
  assert.match(emparejar(['Pollo Asado.jpg'], dos).sinAsignar[0].motivo, /ambiguo/)
  const rep: ProductoCarta[] = [{ id: 1, name: 'Mixta', price: 1 }, { id: 2, name: 'MIXTA', price: 1 }]
  assert.match(emparejar(['Mixta.jpg'], rep).sinAsignar[0].motivo, /repetido/)
})

test('emparejar: archivos que no son un plato quedan sin asignar', () => {
  const r = emparejar(['Fiesta y Parque Infantil Info.jpg', 'Cortes de Carne y Ensaladas.jpg', 'Banquete Burger.jpg'], PRODUCTOS)
  assert.equal(r.asignaciones.length, 0)
  assert.equal(r.sinAsignar.length, 3)
})

test('emparejar: dos archivos al mismo producto → ninguno se asigna', () => {
  const r = emparejar(['Mixta - REF 9.jpg', 'Mixta - menu.jpg'], PRODUCTOS)
  assert.equal(r.asignaciones.length, 0)
  assert.equal(r.sinAsignar.filter(s => /choque/.test(s.motivo)).length, 2)
})
