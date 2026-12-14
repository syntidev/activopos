import { test, expect, request as pwRequest, type APIRequestContext } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { ensureOwnBusinessA } from './helpers/own-business'

/**
 * Los dos switches del Kit 200K, en sus 4 combinaciones (menú on/off × venta on/off). Negocio propio ZZ A, base temporal:
 *  - enlace "200K" del menú: depende SOLO de «Mostrar enlace en el menú» (no de la venta);
 *  - /evento/<slug>/kit y /kit-200k: tienda con la venta abierta, telón con la venta cerrada;
 *  - productos del kit en el catálogo: solo con la venta abierta.
 * La config se guarda por el PATCH del panel (así se prueba también que invalida la caché del catálogo).
 * /kit-200k es del negocio de slug fijo "onbike": solo se toca en base temporal (TEST_DB) y se restaura.
 * /200k es el mismo /kit-200k reescrito en el dominio propio: no se prueba aparte sin CUSTOM_DOMAINS.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

let bid = 0
let adminId = 0
let slug = ''
let admin: APIRequestContext
let plantillaPrevia = ''
let onbikePrevio = ''
const q = (query: string): string => sql(query.replace(/@BID/g, String(bid)))
const enTemporal = (): boolean => !!process.env.TEST_DB && process.env.TEST_DB !== 'activopos'

const cfg = (activo: boolean, menu: boolean): Record<string, unknown> => ({
  nombre_evento: 'ZZS Evento', fecha_texto: 'x', badge_hero: '', seo_title: '', seo_description: '',
  activo, mostrar_en_header: menu,
})
const JSON_SQL = (activo: boolean, menu: boolean): string =>
  `JSON_OBJECT('nombre_evento','ZZS Evento','fecha_texto','x','badge_hero','','seo_title','','seo_description','','activo',${activo},'mostrar_en_header',${menu})`

const limpiar = (): void => {
  q("DELETE FROM product_collections WHERE product_id IN (SELECT id FROM products WHERE business_id=@BID AND name LIKE 'ZZS %')")
  q('DELETE FROM product_components WHERE business_id=@BID')
  q("DELETE FROM collections WHERE business_id=@BID AND slug='200k'")
  q("DELETE FROM products WHERE business_id=@BID AND name LIKE 'ZZS %'")
  q('DELETE FROM eventos WHERE business_id=@BID')
}

test.beforeAll(async () => {
  const b = ensureOwnBusinessA()
  bid = b.businessId; adminId = b.adminId; slug = b.slug
  plantillaPrevia = q('SELECT catalog_template FROM businesses WHERE id=@BID')
  limpiar()
  // El menú con el enlace "200K" es el del catálogo premium.
  q("UPDATE businesses SET catalog_template='premium', reservas_enabled=1, catalog_active=1, evento_enabled=1 WHERE id=@BID")
  q("INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,updated_at) VALUES (@BID,'" + slug + "','ZZS Gran Fondo',2027,'2027-09-08',NOW(3))")
  q("INSERT INTO products (business_id,name,images,updated_at,price_per_unit_usd,product_type,active,available_in_pos,catalog_visibility) VALUES (@BID,'ZZS Kit 200K','[]',NOW(3),100,'combo',1,1,'visible'),(@BID,'ZZS Maillot','[]',NOW(3),60,'simple',1,1,'visible'),(@BID,'ZZS Bidon normal','[]',NOW(3),5,'simple',1,1,'visible')")
  const kit = Number(q("SELECT id FROM products WHERE business_id=@BID AND name='ZZS Kit 200K'"))
  const comp = Number(q("SELECT id FROM products WHERE business_id=@BID AND name='ZZS Maillot'"))
  q(`INSERT INTO product_components (business_id,parent_id,component_id,quantity) VALUES (@BID,${kit},${comp},1)`)
  if (enTemporal()) onbikePrevio = sql("SELECT IFNULL(HEX(kit200k_config),'') FROM businesses WHERE catalog_slug='onbike'")
  if (enTemporal()) { // la copia temporal de onbike no trae el kit: se siembra uno mínimo para ver la tienda y se borra al final
    const ob = Number(sql("SELECT id FROM businesses WHERE catalog_slug='onbike'"))
    sql(`DELETE FROM product_components WHERE business_id=${ob} AND parent_id IN (SELECT id FROM products WHERE business_id=${ob} AND name LIKE 'ZZS %')`)
    sql(`DELETE FROM products WHERE business_id=${ob} AND name LIKE 'ZZS %'`)
    sql(`INSERT INTO products (business_id,name,images,updated_at,price_per_unit_usd,product_type,active,available_in_pos,catalog_visibility) VALUES (${ob},'ZZS Kit onbike','[]',NOW(3),100,'combo',1,1,'visible'),(${ob},'ZZS Maillot onbike','[]',NOW(3),60,'simple',1,1,'visible')`)
    sql(`INSERT INTO product_components (business_id,parent_id,component_id,quantity) SELECT ${ob}, k.id, c.id, 1 FROM products k, products c WHERE k.business_id=${ob} AND k.name='ZZS Kit onbike' AND c.business_id=${ob} AND c.name='ZZS Maillot onbike'`)
  }
  const jwt = await new SignJWT({ userId: adminId, businessId: bid, role: 'admin', name: 'ZZS Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  admin = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: 'activopos_session=' + jwt } })
})
test.afterAll(async () => {
  limpiar()
  q(`UPDATE businesses SET catalog_template='${plantillaPrevia}', reservas_enabled=0, evento_enabled=0, kit200k_config=NULL WHERE id=@BID`)
  if (enTemporal()) {
    const ob = Number(sql("SELECT id FROM businesses WHERE catalog_slug='onbike'"))
    sql(`DELETE FROM product_components WHERE business_id=${ob} AND parent_id IN (SELECT id FROM products WHERE business_id=${ob} AND name LIKE 'ZZS %')`)
    sql(`DELETE FROM products WHERE business_id=${ob} AND name LIKE 'ZZS %'`)
  }
  if (enTemporal()) sql("UPDATE businesses SET kit200k_config=" + (onbikePrevio ? `CONVERT(UNHEX('${onbikePrevio}') USING utf8mb4)` : 'NULL') + " WHERE catalog_slug='onbike'")
})

const COMBOS: Array<{ menu: boolean; venta: boolean }> = [
  { menu: true, venta: true }, { menu: true, venta: false }, { menu: false, venta: true }, { menu: false, venta: false },
]

for (const { menu, venta } of COMBOS) {
  test.describe(`menú ${menu ? 'ON' : 'OFF'} · venta ${venta ? 'ABIERTA' : 'CERRADA'}`, () => {
    test.beforeAll(async () => {
      const r = await admin.patch('/api/config/kit200k', { data: cfg(venta, menu) })
      expect(r.status(), await r.text()).toBe(200)
      if (enTemporal()) sql("UPDATE businesses SET kit200k_config=" + JSON_SQL(venta, menu) + " WHERE catalog_slug='onbike'")
    })

    test('enlace 200K del menú: aparece solo con «Mostrar enlace en el menú» y lleva al kit', async ({ page }) => {
      await page.goto(`/catalogo-premium/${slug}`, { waitUntil: 'networkidle' })
      const enlace = page.getByRole('link', { name: '200K', exact: true })
      if (!menu) { await expect(enlace).toHaveCount(0); return }
      await expect(enlace.first()).toBeVisible()
      expect(await enlace.first().getAttribute('href')).toBe('/kit-200k')
    })

    test(`/evento/<slug>/kit muestra ${venta ? 'la tienda' : 'el telón'}`, async ({ page }) => {
      const res = await page.goto(`/evento/${slug}/kit`, { waitUntil: 'networkidle' })
      expect(res?.status()).toBe(200)
      await expect(page.locator('[data-telon]')).toHaveCount(venta ? 0 : 2)
      if (!venta) expect(await page.locator('meta[name="robots"]').first().getAttribute('content')).toMatch(/noindex/)
    })

    test(`/kit-200k muestra ${venta ? 'la tienda' : 'el telón'}`, async ({ page }) => {
      test.skip(!enTemporal(), 'solo en base temporal: no se toca el negocio onbike real')
      const res = await page.goto('/kit-200k', { waitUntil: 'networkidle' })
      expect(res?.status()).toBe(200)
      await expect(page.locator('[data-telon]')).toHaveCount(venta ? 0 : 2)
    })

    test(`productos del kit ${venta ? 'dentro' : 'fuera'} del catálogo; el resto siempre`, async ({ request }) => {
      const lista = await (await request.get(`/api/catalog/${slug}`)).text()
      expect(lista.includes('ZZS Kit 200K')).toBe(venta)
      expect(lista.includes('ZZS Maillot')).toBe(venta)
      expect(lista).toContain('ZZS Bidon normal')
    })
  })
}

test('panel: etiquetas nuevas y línea de estado según la venta', async ({ browser }) => {
  const jwt = await new SignJWT({ userId: adminId, businessId: bid, role: 'admin', name: 'ZZS Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  const ctx = await browser.newContext({ baseURL: BASE })
  await ctx.addCookies([{ name: 'activopos_session', value: jwt, url: BASE }])
  const page = await ctx.newPage()
  await page.goto('/configuracion', { waitUntil: 'networkidle' })
  await page.locator('[data-tab="kit200k"]:visible').first().click()
  const venta = page.getByRole('button', { name: 'Venta del kit abierta' })
  await expect(page.getByRole('button', { name: 'Mostrar enlace en el menú' })).toBeVisible()
  const estado = page.locator('[data-testid="kit-estado-publico"]')
  if ((await venta.getAttribute('aria-pressed')) === 'true') await venta.click()
  await expect(estado).toContainText('Hoy el público ve: el telón (Muy pronto)')
  await venta.click()
  await expect(estado).toContainText('Hoy el público ve: la tienda del kit')
  await ctx.close()
})
