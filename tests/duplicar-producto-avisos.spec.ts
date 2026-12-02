import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { sql } from './alta-helpers'
import { BASE, BUSINESS_ID, apiAs, cleanupTestProducts, login } from './d-tenant'

/**
 * Duplicar producto: el aviso "No se copiaron: ..." lista EXACTAMENTE lo que el original tiene (opciones, componentes del combo,
 * colecciones) y nada más. Solo tenant 267 "ZZ D Pruebas". Siembra por la API real + SQL de las tablas hijas y limpia al final.
 */
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

const P = 'ZZ DupAv'
const COLA = 'Agrégalos de nuevo en el producto nuevo.'
let api: APIRequestContext
const ids: Record<string, number> = {}
let comp1 = 0, comp2 = 0

async function crear(name: string): Promise<number> {
  const r = await api.post('/api/products', { data: { name: `${P} ${name}`, cost_per_unit_usd: 1, price_per_unit_usd: 5, stock_quantity: 3 } })
  expect(r.status(), await r.text()).toBe(201)
  return ((await r.json()) as { product: { id: number } }).product.id
}
const grupo = (pid: number, nombre: string, ...opciones: string[]): void => {
  sql(`INSERT INTO product_option_groups (product_id,name,required,multiple,sort_order,is_active) VALUES (${pid},'${nombre}',0,0,0,1)`)
  const gid = Number(sql(`SELECT MAX(id) FROM product_option_groups WHERE product_id=${pid}`))
  for (const o of opciones) sql(`INSERT INTO product_options (group_id,name,price_extra_usd,sort_order,is_active) VALUES (${gid},'${o}',1,0,1)`)
}
const componente = (parent: number, comp: number): void => {
  sql(`INSERT INTO product_components (business_id,parent_id,component_id,quantity,unit_label) VALUES (${BUSINESS_ID},${parent},${comp},1,'und')`)
}
const hijos = (pid: number): string => sql(`SELECT CONCAT((SELECT COUNT(*) FROM product_option_groups WHERE product_id=${pid}),'|',(SELECT COUNT(*) FROM product_components WHERE parent_id=${pid}),'|',(SELECT COUNT(*) FROM product_collections WHERE product_id=${pid}))`)

function limpiar(): void {
  const mios = `SELECT id FROM products WHERE business_id=${BUSINESS_ID} AND name LIKE '${P}%'`
  sql(`DELETE FROM product_collections WHERE product_id IN (${mios})`)
  sql(`DELETE FROM collections WHERE business_id=${BUSINESS_ID} AND slug LIKE 'zz-dupav-%'`)
  sql(`DELETE FROM product_components WHERE business_id=${BUSINESS_ID} AND (parent_id IN (${mios}) OR component_id IN (${mios}))`)
  sql(`DELETE FROM product_options WHERE group_id IN (SELECT id FROM product_option_groups WHERE product_id IN (${mios}))`)
  sql(`DELETE FROM product_option_groups WHERE product_id IN (${mios})`)
  cleanupTestProducts('DupAv') // el helper antepone "ZZ "
}

test.beforeAll(async () => {
  limpiar()
  api = await apiAs()
  comp1 = await crear('Componente 1')
  comp2 = await crear('Componente 2')
  ids.simple = await crear('Simple')
  ids.opciones = await crear('Con opciones')
  ids.combo = await crear('Combo')
  ids.todo = await crear('Combo con opciones y colección')
  grupo(ids.opciones, 'Salsa', 'Rosada', 'Ajo')
  grupo(ids.opciones, 'Tamaño', 'Grande')
  componente(ids.combo, comp1); componente(ids.combo, comp2)
  sql(`UPDATE products SET product_type='combo' WHERE id IN (${ids.combo},${ids.todo})`)
  grupo(ids.todo, 'Extra', 'Queso')
  componente(ids.todo, comp1)
  sql(`INSERT INTO collections (business_id,slug,name,active) VALUES (${BUSINESS_ID},'zz-dupav-col','${P} Colección',1)`)
  const col = Number(sql(`SELECT id FROM collections WHERE business_id=${BUSINESS_ID} AND slug='zz-dupav-col'`))
  sql(`INSERT INTO product_collections (product_id,collection_id) VALUES (${ids.todo},${col})`)
})

test.afterAll(async () => {
  await api?.dispose()
  limpiar()
})

async function abrir(page: Page, id: number): Promise<void> {
  await login(page)
  await page.goto(`/productos/nuevo?duplicar=${id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Duplicar producto' })).toBeVisible({ timeout: 60_000 })
}

async function guardarYComprobarSinHijos(page: Page, nombreCopia: string): Promise<void> {
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/products') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Guardar producto' }).click(),
  ])
  expect(resp.status(), await resp.text()).toBe(201)
  const copia = Number(sql(`SELECT id FROM products WHERE business_id=${BUSINESS_ID} AND name='${nombreCopia}'`))
  expect(copia).toBeGreaterThan(0)
  expect(hijos(copia), 'la copia no hereda opciones, componentes ni colecciones').toBe('0|0|0')
}

test('control: producto sin opciones, componentes ni colecciones → sin aviso', async ({ page }) => {
  await abrir(page, ids.simple)
  await expect(page.getByLabel('Nombre', { exact: false }).first()).toHaveValue(`${P} Simple (copia)`, { timeout: 30_000 })
  await page.waitForLoadState('networkidle') // terminan las 3 consultas del aviso antes de afirmar la ausencia
  await expect(page.getByTestId('dup-aviso')).toHaveCount(0)
})

test('solo opciones: el aviso dice únicamente "las opciones"; la copia no trae grupos', async ({ page }) => {
  await abrir(page, ids.opciones)
  await expect(page.getByTestId('dup-aviso')).toHaveText(`No se copiaron: las opciones. ${COLA}`, { timeout: 30_000 })
  expect(hijos(ids.opciones)).toBe('2|0|0') // el original conserva sus 2 grupos
  await guardarYComprobarSinHijos(page, `${P} Con opciones (copia)`)
  expect(hijos(ids.opciones)).toBe('2|0|0')
})

test('solo combo (componentes): el aviso dice únicamente "los componentes del combo"; la copia no trae componentes', async ({ page }) => {
  await abrir(page, ids.combo)
  await expect(page.getByTestId('dup-aviso')).toHaveText(`No se copiaron: los componentes del combo. ${COLA}`, { timeout: 30_000 })
  expect(hijos(ids.combo)).toBe('0|2|0')
  await guardarYComprobarSinHijos(page, `${P} Combo (copia)`)
  expect(hijos(ids.combo)).toBe('0|2|0')
})

test('combo con opciones y colección: lista las tres cosas, en ese orden, y nada más', async ({ page }) => {
  await abrir(page, ids.todo)
  await expect(page.getByTestId('dup-aviso')).toHaveText(`No se copiaron: las opciones, los componentes del combo, las colecciones. ${COLA}`, { timeout: 30_000 })
  expect(hijos(ids.todo)).toBe('1|1|1')
})
