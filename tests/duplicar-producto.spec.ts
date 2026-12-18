import { test, expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import fs from 'node:fs'
import path from 'node:path'
import { envValue, sql } from './alta-helpers'
import { zzVacio } from './helpers/own-business-carta'

/**
 * Duplicar producto (fase 1), SOLO en el tenant propio 217 (ZZ B). Siembra por la API real, verifica en DB y deja el 217 como estaba.
 * Correr con la copia local de la rama: DB_NAME=activopos_kds TEST_DB=activopos_kds E2E_BASE_URL=http://localhost:3000.
 * Capturas en .doc/duplicar-producto/.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
// Negocio ZZ vacío propio del spec (antes el 217 vacío y el admin 162 fijos de la PC de Carlos).
const { businessId: BID, adminId: ADMIN } = zzVacio('zzb-duplicar', 'ZZ B Duplicar')
const OUT = path.join(__dirname, '..', '.doc', 'duplicar-producto')
const PREFIX = 'ZZ Dup'
const VIEWPORTS = [{ n: '1280', w: 1280, h: 900 }, { n: '375', w: 375, h: 812 }]

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

const token = (role: string) =>
  new SignJWT({ userId: ADMIN, businessId: BID, role, name: 'ZZ B Pruebas' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
const sesion = async (page: Page): Promise<void> => {
  await page.context().clearCookies()
  await page.context().addCookies([{ name: 'activopos_session', value: await token('admin'), url: BASE }])
}
const row = (q: string): string => sql(q)

/** Columnas que un duplicado debe heredar idénticas (todo menos nombre, sku, código de barras, imágenes, stock, visibilidad en catálogo e id). */
const HEREDA = ['category_id', 'brand_id', 'sale_mode', 'product_type', 'unit_type', 'unit_label', 'unit_step', 'base_unit_label', 'cost_per_unit_usd',
  'cost_unknown', 'price_per_unit_usd', 'wholesale_price_usd', 'precio_divisa', 'precio_cashea', 'location', 'notes', 'description', 'min_stock',
  'is_available', 'has_variants', 'availability', 'is_favorite', 'badge', 'subcategory', 'is_featured',
  'is_fixed_price', 'financing_excluded', 'financing_eligible', 'sort_order']
const snapshot = (id: number): string => row(`SELECT CONCAT_WS('|',${HEREDA.map(c => `IFNULL(${c},'∅')`).join(',')}) FROM products WHERE id=${id}`)
const stockNeto = (id: number): number => Number(row(`SELECT IFNULL(SUM(quantity),0) FROM inventory_entries WHERE product_id=${id}`))
const completo = (id: number): string => row(`SELECT CONCAT_WS('|',name,IFNULL(sku,'∅'),IFNULL(barcode,'∅'),IFNULL(images,'∅'),${HEREDA.map(c => `IFNULL(${c},'∅')`).join(',')},updated_at) FROM products WHERE id=${id}`)
const variantes = (id: number): string => row(`SELECT IFNULL(GROUP_CONCAT(CONCAT_WS('/',tipo,valor,IFNULL(variant_group,'∅'),stock,IFNULL(sku,'∅'),IFNULL(barcode,'∅')) ORDER BY valor SEPARATOR ';'),'') FROM product_variants WHERE product_id=${id}`)

let api: APIRequestContext
let idSimple = 0, idVar = 0, brandId = 0, catId = 0, collId = 0
let plan0 = ''

test.beforeAll(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  expect(row(`SELECT COUNT(*) FROM products WHERE business_id=${BID}`), 'el 217 debe estar sin productos antes de sembrar').toBe('0')
  plan0 = row(`SELECT IFNULL(catalog_plan,'') FROM businesses WHERE id=${BID}`)
  expect(plan0).toBe('negocio_activo')
  api = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token('admin')}` } })
  sql(`INSERT INTO categories (business_id,name) VALUES (${BID},'${PREFIX} Cat')`)
  catId = Number(row(`SELECT id FROM categories WHERE business_id=${BID} AND name='${PREFIX} Cat'`))
  sql(`INSERT INTO brands (business_id,name,search_term) VALUES (${BID},'${PREFIX} Marca','zz')`)
  brandId = Number(row(`SELECT id FROM brands WHERE business_id=${BID} AND name='${PREFIX} Marca'`))
  const base = {
    category_id: catId, brand_id: brandId, description: 'Descripción de prueba', notes: 'Nota interna', location: 'Estante 3', min_stock: 4,
    cost_per_unit_usd: 7.5, price_per_unit_usd: 12.5, precio_divisa: 11.25, precio_cashea: 13.75, wholesale_price_usd: 10, badge: 'popular',
    subcategory: 'Demo', is_favorite: true, is_featured: true, is_fixed_price: true, financing_excluded: true, show_in_catalog: true, catalog_visibility: 'visible',
    images: [`/storage/tenants/${BID}/products/zz-dup-1.webp`],
  }
  const crear = async (data: object): Promise<number> => {
    const r = await api.post('/api/products', { data })
    expect(r.status(), await r.text()).toBe(201)
    return ((await r.json()) as { product: { id: number } }).product.id
  }
  idSimple = await crear({ ...base, name: `${PREFIX} Simple`, sku: 'ZZ-DUP-S1', barcode: '7591111100001', stock_quantity: 25 })
  idVar = await crear({
    ...base, name: `${PREFIX} Variantes`, sku: 'ZZ-DUP-V1', barcode: '7591111100002', has_variants: true,
    variants: [
      { tipo: 'color', valor: 'Rojo', stock: 5, sku: 'ZZ-DUP-VR', barcode: '7591111100003' },
      { tipo: 'color', valor: 'Azul', stock: 7, sku: 'ZZ-DUP-VA', barcode: '7591111100004' },
    ],
  })
  // Solo el de variantes pertenece a una colección: el aviso "No se copiaron" debe salir ahí y no en el simple.
  sql(`INSERT INTO collections (business_id,slug,name,active) VALUES (${BID},'zz-dup-col','${PREFIX} Colección',1)`)
  collId = Number(row(`SELECT id FROM collections WHERE business_id=${BID} AND slug='zz-dup-col'`))
  sql(`INSERT INTO product_collections (product_id,collection_id) VALUES (${idVar},${collId})`)
})

test.afterAll(async () => {
  const mios = `SELECT id FROM products WHERE business_id=${BID}`
  sql(`DELETE FROM product_collections WHERE product_id IN (${mios})`)
  sql(`DELETE FROM collections WHERE business_id=${BID} AND slug='zz-dup-col'`)
  sql(`DELETE FROM inventory_entries WHERE product_id IN (${mios})`)
  sql(`DELETE FROM product_variants WHERE product_id IN (${mios})`)
  sql(`DELETE FROM products WHERE business_id=${BID}`)
  sql(`DELETE FROM brands WHERE business_id=${BID} AND name='${PREFIX} Marca'`)
  sql(`DELETE FROM categories WHERE business_id=${BID} AND name='${PREFIX} Cat'`)
  sql(`UPDATE businesses SET catalog_plan='${plan0}' WHERE id=${BID}`)
  await api?.dispose()
})

test('a) duplicar producto simple: sin sku/barcode/imágenes, stock 0, resto idéntico, el original no cambia; guardar sin tocar el código no da 409', async ({ page }) => {
  const antes = completo(idSimple)
  await sesion(page)
  await page.goto(`/productos/nuevo?duplicar=${idSimple}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Duplicar producto' })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByLabel('Nombre', { exact: false }).first()).toHaveValue(`${PREFIX} Simple (copia)`, { timeout: 30_000 })
  await expect(page.getByTestId('dup-aviso')).toHaveCount(0) // el simple no tiene opciones, componentes ni colecciones
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/products') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Guardar producto' }).click(),
  ])
  expect(resp.status(), 'duplicar y guardar sin tocar el código de barras no debe dar 409').toBe(201)
  await expect(page).toHaveURL(/\/productos$/, { timeout: 30_000 })

  const copia = Number(row(`SELECT id FROM products WHERE business_id=${BID} AND name='${PREFIX} Simple (copia)'`))
  expect(copia).toBeGreaterThan(0)
  expect(row(`SELECT IFNULL(sku,'∅') FROM products WHERE id=${copia}`)).toBe('∅')
  expect(row(`SELECT IFNULL(barcode,'∅') FROM products WHERE id=${copia}`)).toBe('∅')
  expect(row(`SELECT IFNULL(NULLIF(images,'[]'),'∅') FROM products WHERE id=${copia}`)).toBe('∅')
  expect(stockNeto(copia)).toBe(0)
  expect(row(`SELECT CONCAT(catalog_visibility,'/',show_in_catalog) FROM products WHERE id=${copia}`)).toBe('hidden/0') // la copia nace oculta del catálogo
  expect(snapshot(copia)).toBe(snapshot(idSimple)) // todo lo demás, idéntico (incluye marca, divisa, cashea, costo, notas, ubicación)
  expect(completo(idSimple)).toBe(antes)            // el original no cambió (ni sku, ni código, ni imágenes, ni updated_at)
  expect(stockNeto(idSimple)).toBe(25)
})

test('a) duplicar producto con variantes: estructura copiada con sku/código vacíos y stock 0; avisa lo no copiado (colecciones) y el original no cambia', async ({ page }) => {
  const antes = completo(idVar)
  const variantesAntes = variantes(idVar)
  await sesion(page)
  const variantesCargadas = page.waitForResponse(r => new RegExp(`/api/products/${idVar}/variants$`).test(r.url()), { timeout: 60_000 })
  await page.goto(`/productos/nuevo?duplicar=${idVar}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Duplicar producto' })).toBeVisible({ timeout: 60_000 })
  await variantesCargadas
  // d) El aviso aparece solo cuando corresponde: este original sí pertenece a una colección.
  await expect(page.getByTestId('dup-aviso')).toContainText('No se copiaron: las colecciones', { timeout: 30_000 })
  await expect(page.getByTestId('dup-aviso')).not.toContainText('opciones')
  await expect(page.getByTestId('dup-aviso')).not.toContainText('componentes')
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/products') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Guardar producto' }).click(),
  ])
  expect(resp.status()).toBe(201)
  // Lo que viajó en el POST: la estructura de variantes, sin sku, código ni stock (ni imágenes en el producto).
  const enviado = resp.request().postDataJSON() as { barcode: string | null; sku: string | null; images: string[]; stock_quantity: number; variants: Array<{ valor: string; sku: string | null; barcode: string | null; stock: number }> }
  expect(enviado.sku).toBeNull(); expect(enviado.barcode).toBeNull(); expect(enviado.images).toEqual([]); expect(enviado.stock_quantity).toBe(0)
  expect(enviado.variants.map(v => v.valor).sort()).toEqual(['Azul', 'Rojo'])
  for (const v of enviado.variants) { expect(v.sku).toBeNull(); expect(v.barcode).toBeNull(); expect(v.stock).toBe(0) }
  await expect(page).toHaveURL(/\/productos$/, { timeout: 30_000 })

  const copia = Number(row(`SELECT id FROM products WHERE business_id=${BID} AND name='${PREFIX} Variantes (copia)'`))
  expect(copia).toBeGreaterThan(0)
  expect(row(`SELECT IFNULL(sku,'∅') FROM products WHERE id=${copia}`)).toBe('∅')
  expect(row(`SELECT IFNULL(barcode,'∅') FROM products WHERE id=${copia}`)).toBe('∅')
  expect(snapshot(copia)).toBe(snapshot(idVar))
  expect(variantes(copia)).toBe('color/Azul/∅/0/∅/∅;color/Rojo/∅/0/∅/∅') // tipo y valor copiados; grupo, sku, código y stock vacíos/0
  expect(row(`SELECT COUNT(*) FROM product_collections WHERE product_id=${copia}`)).toBe('0') // las colecciones no se copian
  expect(completo(idVar)).toBe(antes)
  expect(variantes(idVar)).toBe(variantesAntes)
})

test('c) cuenta Gratis con 40 productos: guardar el duplicado muestra PLAN_LIMIT, sin crashear ni crear nada', async ({ page }) => {
  const activos = Number(row(`SELECT COUNT(*) FROM products WHERE business_id=${BID} AND active=1`))
  for (let i = activos; i < 40; i++) {
    sql(`INSERT INTO products (business_id,name,sale_mode,price_per_unit_usd,active,updated_at) VALUES (${BID},'${PREFIX} Relleno ${i}','unit',1,1,NOW(3))`)
  }
  expect(row(`SELECT COUNT(*) FROM products WHERE business_id=${BID} AND active=1`)).toBe('40')
  sql(`UPDATE businesses SET catalog_plan='gratis' WHERE id=${BID}`)
  const total = row(`SELECT COUNT(*) FROM products WHERE business_id=${BID}`)
  await sesion(page)
  await page.goto(`/productos/nuevo?duplicar=${idSimple}`)
  await expect(page.getByLabel('Nombre', { exact: false }).first()).toHaveValue(`${PREFIX} Simple (copia)`, { timeout: 60_000 })
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/products') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Guardar producto' }).click(),
  ])
  expect(resp.status()).toBe(403)
  expect(((await resp.json()) as { code?: string }).code).toBe('PLAN_LIMIT')
  await expect(page.getByText(/Límite de 40 productos alcanzado/).first()).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('h1', { hasText: 'Duplicar producto' })).toHaveCount(1) // la pantalla sigue viva (el modal de plan la cubre, no la reemplaza)
  expect(row(`SELECT COUNT(*) FROM products WHERE business_id=${BID}`)).toBe(total) // no se creó nada
  sql(`UPDATE businesses SET catalog_plan='${plan0}' WHERE id=${BID}`)
  sql(`DELETE FROM products WHERE business_id=${BID} AND name LIKE '${PREFIX} Relleno %'`)
})

test('f) botón Duplicar en la fila de /productos y en la pantalla de editar; capturas 1280 y 375', async ({ page }) => {
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.w, height: vp.h })
    await sesion(page)
    await page.goto('/productos')
    const boton = page.getByRole('button', { name: `Duplicar ${PREFIX} Simple`, exact: true })
    await expect(boton).toBeVisible({ timeout: 60_000 })
    await boton.scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(OUT, `lista-boton-duplicar-${vp.n}.png`) })

    await page.goto(`/productos/${idSimple}/editar`)
    await expect(page.getByTestId('editar-duplicar')).toBeVisible({ timeout: 60_000 })
    await page.screenshot({ path: path.join(OUT, `editar-boton-duplicar-${vp.n}.png`) })
    await page.getByTestId('editar-duplicar').click()
    await expect(page).toHaveURL(new RegExp(`/productos/nuevo\\?duplicar=${idSimple}$`))
    await expect(page.getByLabel('Nombre', { exact: false }).first()).toHaveValue(`${PREFIX} Simple (copia)`, { timeout: 60_000 })
    await page.screenshot({ path: path.join(OUT, `formulario-precargado-${vp.n}.png`) })

    await page.goto(`/productos/nuevo?duplicar=${idVar}`)
    await expect(page.getByTestId('dup-aviso')).toBeVisible({ timeout: 60_000 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await page.screenshot({ path: path.join(OUT, `formulario-precargado-aviso-${vp.n}.png`) })
  }
})

const copiaDe = (nombre: string): number => Number(row(`SELECT MAX(id) FROM products WHERE business_id=${BID} AND name='${nombre} (copia)'`))
const detalle = (id: number): string => row(`SELECT IFNULL(GROUP_CONCAT(CONCAT_WS('/',tipo,valor,IFNULL(color_hex,'∅'),IFNULL(cost_usd,'∅'),IFNULL(combination_key,'∅'),stock) ORDER BY valor SEPARATOR ';'),'') FROM product_variants WHERE product_id=${id}`)
const guardar = async (page: Page): Promise<number> => {
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/products') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Guardar producto' }).click(),
  ])
  return resp.status()
}
const crearApi = async (data: object): Promise<number> => {
  const r = await api.post('/api/products', { data })
  expect(r.status(), await r.text()).toBe(201)
  return ((await r.json()) as { product: { id: number } }).product.id
}

test('g) variantes: color_hex, cost_usd, combination_key y tipo combinado se copian; la copia nace oculta', async ({ page }) => {
  const idColor = await crearApi({ name: `${PREFIX} Color`, price_per_unit_usd: 5, has_variants: true, catalog_visibility: 'visible', show_in_catalog: true,
    variants: [{ tipo: 'color', valor: 'Rojo', stock: 3 }, { tipo: 'color', valor: 'Azul', stock: 4 }] })
  sql(`UPDATE product_variants SET color_hex='#FF0000', cost_usd=3.25 WHERE product_id=${idColor} AND valor='Rojo'`)
  sql(`UPDATE product_variants SET color_hex='#0000FF', cost_usd=4.5 WHERE product_id=${idColor} AND valor='Azul'`)
  const idCombo = await crearApi({ name: `${PREFIX} Combinada`, price_per_unit_usd: 5, has_variants: true,
    variant_dimensions: [{ tipo: 'talla', valores: ['S', 'M'] }, { tipo: 'color', valores: ['Negro'] }],
    variant_combinations: [{ combination_key: 'S-Negro', stock: 2 }, { combination_key: 'M-Negro', stock: 3 }] })
  for (const [id, nombre] of [[idColor, `${PREFIX} Color`], [idCombo, `${PREFIX} Combinada`]] as const) {
    await sesion(page)
    const cargadas = page.waitForResponse(r => new RegExp(`/api/products/${id}/variants$`).test(r.url()), { timeout: 60_000 })
    await page.goto(`/productos/nuevo?duplicar=${id}`)
    await cargadas
    await expect(page.getByTestId('dup-variantes-error')).toHaveCount(0)
    await expect(page.getByLabel('Nombre', { exact: false }).first()).toHaveValue(`${nombre} (copia)`, { timeout: 30_000 })
    expect(await guardar(page)).toBe(201)
    await expect(page).toHaveURL(/\/productos$/, { timeout: 30_000 })
    const copia = copiaDe(nombre)
    expect(copia).toBeGreaterThan(0)
    expect(row(`SELECT CONCAT(catalog_visibility,'/',show_in_catalog) FROM products WHERE id=${copia}`)).toBe('hidden/0')
    expect(detalle(copia)).toBe(detalle(id).replace(/\/\d+;/g, '/0;').replace(/\/\d+$/, '/0')) // igual al original, con stock 0
  }
  expect(detalle(copiaDe(`${PREFIX} Color`))).toBe('color/Azul/#0000FF/4.5/∅/0;color/Rojo/#FF0000/3.25/∅/0')
  expect(detalle(copiaDe(`${PREFIX} Combinada`))).toBe('talla+color/M-Negro/∅/∅/M-Negro/0;talla+color/S-Negro/∅/∅/S-Negro/0')
})

test('h) si falla el fetch de variantes: aviso visible y la copia no queda con has_variants sin filas', async ({ page }) => {
  await sesion(page)
  await page.route(`**/api/products/${idVar}/variants`, r => r.abort())
  await page.goto(`/productos/nuevo?duplicar=${idVar}`)
  await expect(page.getByTestId('dup-variantes-error')).toContainText('No se pudieron copiar las variantes', { timeout: 60_000 })
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/products') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Guardar producto' }).click(),
  ])
  expect(resp.status()).toBe(201)
  const enviado = resp.request().postDataJSON() as { has_variants: boolean; variants?: unknown[] }
  expect(enviado.has_variants).toBe(false)
  expect(enviado.variants ?? []).toHaveLength(0)
  const copia = copiaDe(`${PREFIX} Variantes`)
  expect(row(`SELECT has_variants FROM products WHERE id=${copia}`)).toBe('0')
  expect(row(`SELECT COUNT(*) FROM product_variants WHERE product_id=${copia}`)).toBe('0')
})

test('i) nombre de 120 caracteres: la copia se guarda recortada a 112', async ({ page }) => {
  const largo = `ZZ${'N'.repeat(118)}`
  expect(largo).toHaveLength(120)
  const id = await crearApi({ name: largo, price_per_unit_usd: 2 })
  await sesion(page)
  await page.goto(`/productos/nuevo?duplicar=${id}`)
  const campo = page.getByLabel('Nombre', { exact: false }).first()
  await expect(campo).toHaveValue(/ \(copia\)$/, { timeout: 60_000 })
  expect((await campo.inputValue()).length).toBe(112)
  expect(await guardar(page)).toBe(201)
  expect(row(`SELECT MAX(CHAR_LENGTH(name)) FROM products WHERE business_id=${BID} AND name LIKE 'ZZNNN%(copia)'`)).toBe('112')
})

test('j) precio_divisa / precio_cashea fuera de rango dan 400, no 500', async () => {
  for (const campo of ['precio_divisa', 'precio_cashea']) {
    const r = await api.post('/api/products', { data: { name: `${PREFIX} Rango`, price_per_unit_usd: 1, [campo]: 100000000 } })
    expect(r.status(), campo).toBe(400)
  }
  expect(row(`SELECT COUNT(*) FROM products WHERE business_id=${BID} AND name='${PREFIX} Rango'`)).toBe('0')
})

test('k) Guardar queda deshabilitado mientras carga el original y el formulario no aparece hasta entonces', async ({ page }) => {
  await sesion(page)
  await page.route(`**/api/products/${idSimple}`, async r => { await new Promise(res => setTimeout(res, 2500)); await r.continue() })
  await page.goto(`/productos/nuevo?duplicar=${idSimple}`)
  await expect(page.getByTestId('dup-cargando')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Guardar producto' })).toBeDisabled()
  await expect(page.getByLabel('Nombre', { exact: false }).first()).toHaveValue(`${PREFIX} Simple (copia)`, { timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Guardar producto' })).toBeEnabled()
})

test('l) valor de variante de 51 caracteres, combination_key de 51 y tipo combinado de más de 30 dan 400, no 500', async () => {
  const largo = 'V'.repeat(51)
  const casos: Array<[string, object]> = [
    ['variants.valor 51', { variants: [{ tipo: 'color', valor: largo, stock: 1 }], has_variants: true }],
    ['variant_combinations.combination_key 51', {
      has_variants: true, variant_dimensions: [{ tipo: 'talla', valores: ['S'] }, { tipo: 'color', valores: ['N'] }],
      variant_combinations: [{ combination_key: largo, stock: 1 }],
    }],
    ['tipo combinado 33', {
      has_variants: true, variant_dimensions: [{ tipo: 'A'.repeat(16), valores: ['S'] }, { tipo: 'B'.repeat(16), valores: ['N'] }],
      variant_combinations: [{ combination_key: 'S-N', stock: 1 }],
    }],
  ]
  for (const [nombre, extra] of casos) {
    const r = await api.post('/api/products', { data: { name: `${PREFIX} Limite`, price_per_unit_usd: 1, ...extra } })
    expect(r.status(), nombre).toBe(400)
  }
  expect(row(`SELECT COUNT(*) FROM products WHERE business_id=${BID} AND name='${PREFIX} Limite'`)).toBe('0')
})

test('m) duplicar un producto con dimensiones "Talla zapato" y "Año" guarda bien (tipo con espacios y acentos)', async ({ page }) => {
  const id = await crearApi({
    name: `${PREFIX} Ejes`, price_per_unit_usd: 5, has_variants: true,
    variant_dimensions: [{ tipo: 'Talla zapato', valores: ['42'] }, { tipo: 'Año', valores: ['2024', '2025'] }],
    variant_combinations: [{ combination_key: '42-2024', stock: 2 }, { combination_key: '42-2025', stock: 3 }],
  })
  await sesion(page)
  const cargadas = page.waitForResponse(r => new RegExp(`/api/products/${id}/variants$`).test(r.url()), { timeout: 60_000 })
  await page.goto(`/productos/nuevo?duplicar=${id}`)
  await cargadas
  await expect(page.getByTestId('dup-variantes-error')).toHaveCount(0)
  await expect(page.getByLabel('Nombre', { exact: false }).first()).toHaveValue(`${PREFIX} Ejes (copia)`, { timeout: 30_000 })
  expect(await guardar(page)).toBe(201)
  const copia = copiaDe(`${PREFIX} Ejes`)
  expect(copia).toBeGreaterThan(0)
  expect(detalle(copia)).toBe('Talla zapato+Año/42-2024/∅/∅/42-2024/0;Talla zapato+Año/42-2025/∅/∅/42-2025/0')
})

test('n) tipo combinado de más de 30 caracteres: la copia no lo envía y muestra "No se pudieron copiar las variantes"', async ({ page }) => {
  await sesion(page)
  await page.route(`**/api/products/${idVar}/variants`, r => r.fulfill({
    json: { ok: true, variants: [{ id: 1, tipo: 'T'.repeat(31), valor: 'A-B', sku: null, barcode: null, precio_extra: 0, price_usd: null, divisa_price_usd: null, stock: 1, variant_group: null, combination_key: 'A-B' }] },
  }))
  await page.goto(`/productos/nuevo?duplicar=${idVar}`)
  await expect(page.getByTestId('dup-variantes-error')).toContainText('No se pudieron copiar las variantes', { timeout: 60_000 })
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/products') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Guardar producto' }).click(),
  ])
  expect(resp.status()).toBe(201) // sin 500
  const enviado = resp.request().postDataJSON() as { has_variants: boolean; variants?: unknown[] }
  expect(enviado.has_variants).toBe(false)
  expect(enviado.variants ?? []).toHaveLength(0)
})
