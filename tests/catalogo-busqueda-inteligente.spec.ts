import { test, expect, type APIRequestContext } from '@playwright/test'
import { sql } from './alta-helpers'
import { BASE, BUSINESS_ID, SLUG, apiAs, assertOwnTenant, cleanupTestProducts } from './d-tenant'
import { expandWord, withDefaultSynonyms } from '../src/lib/search-synonyms'

/**
 * GET /api/catalog/[slug]/search: corrección de ortografía, sugerencias cuando no hay nada y sinónimos venezolanos de
 * base. Escribe productos en el tenant de pruebas 267 (ZZ D): correr contra una base TEMPORAL, con el servidor en ella.
 */
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial' })

interface Respuesta {
  ok: boolean
  q: string
  results: Array<{ id: number }>
  corregido_de?: string
  corregido_a?: string
  sugerencias?: { productos: number[]; categorias: Array<{ nombre: string; href: string }> }
}

const CATEGORIA = 'ZZ Busq Calzado'
const ids = { zapatos: 0, garmin: 0, zapatillas: 0 }

async function crear(api: APIRequestContext, name: string): Promise<number> {
  const r = await api.post('/api/products', { data: { name, cost_per_unit_usd: 5, price_per_unit_usd: 20, stock_quantity: 4, catalog_visibility: 'visible' } })
  expect(r.status(), JSON.stringify(await r.json().catch(() => ({})))).toBe(201)
  return (await r.json()).product.id as number
}

async function buscar(request: APIRequestContext, q: string): Promise<Respuesta> {
  const res = await request.get(`/api/catalog/${SLUG}/search?q=${encodeURIComponent(q)}`)
  expect(res.status(), q).toBe(200)
  return (await res.json()) as Respuesta
}

test.beforeAll(async () => {
  assertOwnTenant()
  cleanupTestProducts('Busq')
  sql(`DELETE FROM categories WHERE business_id=${BUSINESS_ID} AND name='${CATEGORIA}'`)
  const admin = await apiAs()
  ids.zapatos = await crear(admin, 'ZZ Busq Zapatos Trail')
  ids.garmin = await crear(admin, 'ZZ Busq Garmin Forerunner')
  ids.zapatillas = await crear(admin, 'ZZ Busq Zapatillas Ruta')
  sql(`INSERT INTO categories (business_id,name) VALUES (${BUSINESS_ID},'${CATEGORIA}')`)
  sql(`UPDATE products SET category_id=(SELECT id FROM categories WHERE business_id=${BUSINESS_ID} AND name='${CATEGORIA}') WHERE id=${ids.zapatos}`)
})

test.afterAll(() => {
  cleanupTestProducts('Busq')
  sql(`DELETE FROM categories WHERE business_id=${BUSINESS_ID} AND name='${CATEGORIA}'`)
})

test('"sapatos" se corrige a "zapatos" y devuelve el producto', async ({ request }) => {
  const r = await buscar(request, 'sapatos')
  expect(r.corregido_de, JSON.stringify(r)).toBe('sapatos')
  expect(r.corregido_a).toBe('zapatos')
  expect(r.results.map(x => x.id)).toContain(ids.zapatos)
  expect(r.sugerencias).toBeUndefined()
})

test('"garmn" se corrige a "garmin"', async ({ request }) => {
  const r = await buscar(request, 'garmn')
  expect(r.corregido_a).toBe('garmin')
  expect(r.results.map(x => x.id)).toContain(ids.garmin)
})

test('"gomas" encuentra calzado por sinónimo, sin corrección', async ({ request }) => {
  const r = await buscar(request, 'gomas')
  expect(r.results.map(x => x.id)).toContain(ids.zapatillas)
  expect(r.corregido_a).toBeUndefined()
})

test('una búsqueda sin nada devuelve sugerencias de la categoría más parecida', async ({ request }) => {
  const r = await buscar(request, 'calzadoo')
  expect(r.results).toEqual([])
  expect(r.sugerencias?.productos[0]).toBe(ids.zapatos)
  expect(r.sugerencias?.categorias[0]).toEqual({ nombre: CATEGORIA, href: `/catalogo/${SLUG}/productos?categoria=${encodeURIComponent(CATEGORIA)}` })
})

test('un texto imposible sugiere productos y categorías del catálogo, con tope', async ({ request }) => {
  const r = await buscar(request, 'xqzvbn')
  expect(r.results).toEqual([])
  expect(r.sugerencias?.productos.length).toBeGreaterThan(0)
  expect(r.sugerencias?.productos.length).toBeLessThanOrEqual(6)
  expect(r.sugerencias?.categorias.length).toBeLessThanOrEqual(4)
})

test('compatibilidad: búsqueda normal sin campos nuevos; vacía y slug inválido como siempre', async ({ request }) => {
  const r = await buscar(request, 'forerunner')
  expect(r.results.map(x => x.id)).toContain(ids.garmin)
  expect(r.corregido_de).toBeUndefined()
  expect(r.sugerencias).toBeUndefined()
  expect(await buscar(request, '')).toEqual({ ok: true, q: '', results: [] })
  expect((await request.get('/api/catalog/NO_VALIDO!/search?q=x')).status()).toBe(400)
})

test('sinónimos de base se suman a los del negocio sin pisarlos', () => {
  const propios = [['gomas', 'kikos']]
  const todos = withDefaultSynonyms(propios)
  expect(todos.slice(-propios.length)).toEqual(propios)
  expect(expandWord('gomas', todos)).toEqual(expect.arrayContaining(['tenis', 'zapatillas', 'zapatos deportivos', 'kikos']))
  for (const [a, b] of [['franela', 'camiseta'], ['medias', 'calcetines'], ['lentes', 'gafas'], ['cauchos', 'llantas'], ['koala', 'rinonera'], ['licra', 'culotte'], ['tripa', 'camara']]) {
    expect(expandWord(a, todos)).toContain(b)
  }
})
