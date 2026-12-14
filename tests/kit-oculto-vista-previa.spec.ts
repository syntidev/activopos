import fs from 'fs'
import net from 'net'
import { test, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { expect } from './helpers/expect'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { ensureOwnBusinessA, ensureOnbikeTemporal, estadoNegocio } from './helpers/own-business'
import { firmarVistaPrevia } from '../src/lib/evento-preview'

/**
 * Kit 200K apagado: el público ve el TELÓN (200 + noindex), las APIs dan 404, los productos del kit salen del catálogo y
 * quien trae una vista previa firmada lo ve y puede hacer una reserva de prueba. Negocio propio ZZ A, base temporal:
 *   SMTP_HOST=127.0.0.1 SMTP_PORT=2599 SMTP_USER=u SMTP_PASSWORD=p SMTP_FROM=pruebas@example.com
 *   (servidor sin EVENTO_200K_ANTESALA: este spec es del interruptor del kit, no de la antesala global)
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const SMTP_PORT = 2599
const DIR = '.doc/evento-200k/capturas/kit-oculto'
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

let bid = 0
let adminId = 0
let slug = ''
let adminEmail = ''
let eventoId = 0
let kitId = 0
let componenteId = 0
let franelaId = 0
let admin: APIRequestContext
let restaurar: () => void = () => {}
const q = (query: string): string => sql(query.replace(/@BID/g, String(bid)))

const correos: string[] = []
const sink = net.createServer(socket => {
  let data = false
  let buf = ''
  socket.write('220 sink ESMTP\r\n')
  socket.on('data', chunk => {
    buf += chunk.toString('latin1')
    if (data) {
      if (!buf.endsWith('\r\n.\r\n')) return
      correos.push(buf); buf = ''; data = false
      socket.write('250 OK queued\r\n')
      return
    }
    const lines = buf.split('\r\n')
    buf = lines.pop() ?? ''
    for (const l of lines) {
      const cmd = l.toUpperCase()
      if (cmd.startsWith('EHLO')) socket.write('250-sink\r\n250 AUTH PLAIN LOGIN\r\n')
      else if (cmd.startsWith('AUTH')) socket.write('235 OK\r\n')
      else if (cmd.startsWith('DATA')) { data = true; socket.write('354 go\r\n') }
      else if (cmd.startsWith('QUIT')) { socket.write('221 bye\r\n'); socket.end() }
      else socket.write('250 OK\r\n')
    }
  })
})

const CONFIG = (activo: boolean): string =>
  `JSON_OBJECT('nombre_evento','ZZK Evento','fecha_texto','x','badge_hero','','seo_title','','seo_description','','activo',${activo},'mostrar_en_header',true)`
// Por el PATCH del panel, no por SQL: así se invalida el catálogo cacheado 60 s por los specs anteriores.
const setKit = async (activo: boolean): Promise<void> => {
  const r = await admin.patch('/api/config/kit200k', { data: { nombre_evento: 'ZZK Evento', fecha_texto: 'x', badge_hero: '', seo_title: '', seo_description: '', activo, mostrar_en_header: true } })
  expect(r.status(), await r.text()).toBe(200)
}

const jwt = (): Promise<string> =>
  new SignJWT({ userId: adminId, businessId: bid, role: 'admin', name: 'ZZK Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))

const limpiar = (): void => {
  q("DELETE FROM reservas WHERE business_id=@BID AND cliente_nombre LIKE '%ZZK %'")
  q("DELETE FROM product_collections WHERE product_id IN (SELECT id FROM products WHERE business_id=@BID AND name LIKE 'ZZK %')")
  q('DELETE FROM product_components WHERE business_id=@BID')
  q("DELETE FROM collections WHERE business_id=@BID AND slug='200k'")
  q("DELETE FROM products WHERE business_id=@BID AND name LIKE 'ZZK %'")
  q('DELETE FROM eventos WHERE business_id=@BID')
}

/** Token firmado como lo hace el panel: del evento de este negocio y con su versión vigente. */
const vp = (version = 0, ahora = Date.now()): string => firmarVistaPrevia(eventoId, version, ahora).token
const ruta = (t?: string): string => `/evento/${slug}/kit${t ? `?vp=${encodeURIComponent(t)}` : ''}`

test.beforeAll(async () => {
  test.setTimeout(120_000)
  process.env.JWT_SECRET = envValue('JWT_SECRET')
  await new Promise<void>(res => sink.listen(SMTP_PORT, '127.0.0.1', res))
  fs.mkdirSync(DIR, { recursive: true })
  const b = ensureOwnBusinessA({ guardarEnv: false })
  bid = b.businessId; adminId = b.adminId; slug = b.slug
  restaurar = estadoNegocio(bid)
  adminEmail = q('SELECT email FROM users WHERE id=' + adminId)
  limpiar()
  q("UPDATE businesses SET reservas_enabled=1, catalog_active=1, evento_enabled=1, phone='0414-0000000' WHERE id=@BID")
  q("INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,updated_at) VALUES (@BID,'" + slug + "','ZZK Gran Fondo',2027,'2027-09-08',NOW(3))")
  eventoId = Number(q('SELECT id FROM eventos WHERE business_id=@BID'))
  q("INSERT INTO products (business_id,name,images,updated_at,price_per_unit_usd,product_type,active,available_in_pos,catalog_visibility) VALUES (@BID,'ZZK Kit 200K','[]',NOW(3),100,'combo',1,1,'visible'),(@BID,'ZZK Maillot','[]',NOW(3),60,'simple',1,1,'visible'),(@BID,'ZZK Franela 200K Damas','[]',NOW(3),30,'simple',1,1,'visible'),(@BID,'ZZK Bidon normal','[]',NOW(3),5,'simple',1,1,'visible')")
  kitId = Number(q("SELECT id FROM products WHERE business_id=@BID AND name='ZZK Kit 200K'"))
  componenteId = Number(q("SELECT id FROM products WHERE business_id=@BID AND name='ZZK Maillot'"))
  franelaId = Number(q("SELECT id FROM products WHERE business_id=@BID AND name='ZZK Franela 200K Damas'"))
  q(`INSERT INTO product_components (business_id,parent_id,component_id,quantity) VALUES (@BID,${kitId},${componenteId},1)`)
  q("INSERT INTO collections (business_id,slug,name,active) VALUES (@BID,'200k','ZZK 200K',1)")
  q(`INSERT INTO product_collections (product_id,collection_id) SELECT ${franelaId}, id FROM collections WHERE business_id=@BID AND slug='200k'`)
  admin = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: 'activopos_session=' + await jwt() } })
})
test.afterAll(async () => {
  limpiar()
  restaurar()
  await new Promise<void>(res => sink.close(() => res()))
})

const robots = async (page: Page): Promise<string> =>
  (await page.locator('meta[name="robots"]').first().getAttribute('content')) ?? ''

test.describe('kit apagado, sin token: telón', () => {
  test.beforeAll(async () => { await setKit(false) })

  for (const [ancho, alto] of [[390, 844], [1280, 800]]) {
    test(`/evento/<slug>/kit → 200 con telón y noindex a ${ancho}×${alto}`, async ({ page }) => {
      await page.setViewportSize({ width: ancho, height: alto })
      const res = await page.goto(ruta(), { waitUntil: 'networkidle' })
      expect(res?.status()).toBe(200)
      await expect(page.locator('[data-telon]')).toHaveCount(2)
      await expect(page.getByRole('link', { name: 'Avísame cuando se revele' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Reserva tu cupo' })).toHaveCount(0) // llevaría a esta misma página
      expect(await robots(page)).toMatch(/noindex/)
      await expect(page.locator('[data-testid="franja-vista-previa"]')).toHaveCount(0)
      await page.waitForTimeout(2600)
      await page.screenshot({ path: `${DIR}/telon-kit-${ancho}x${alto}.png` })
    })
  }

  // /kit-200k es del negocio de slug fijo "onbike" (87): su kit se apaga SOLO en una base temporal (TEST_DB) y se restaura al terminar.
  test('/kit-200k → 200 + noindex (telón)', async ({ page }) => {
    test.skip(!process.env.TEST_DB || process.env.TEST_DB === 'activopos', 'solo en base temporal: no se toca el negocio 87 real')
    const restaurarOnbike = ensureOnbikeTemporal()
    try {
      sql("UPDATE businesses SET kit200k_config=" + CONFIG(false) + " WHERE catalog_slug='onbike'")
      const res = await page.goto('/kit-200k', { waitUntil: 'networkidle' })
      expect(res?.status()).toBe(200)
      expect(await robots(page)).toMatch(/noindex/)
      await expect(page.locator('[data-telon]')).toHaveCount(2)
      const falso = await page.request.get('/kit-200k?vp=basura')
      expect(falso.status()).toBe(404)
    } finally {
      restaurarOnbike()
    }
  })

  test('API pública del kit y POST de reserva → 404', async ({ request }) => {
    expect((await request.get(`/api/public/kit-200k/${slug}`)).status()).toBe(404)
    const post = await request.post(`/api/public/reservas/${slug}`, {
      data: { cliente_nombre: 'ZZK Sin token', cliente_telefono: '0414-5550000', cliente_cedula: 'V-12345678', cliente_correo: 'zzk0@example.com', kit_id: kitId, kits: [{ componentes_tallas: { franela_dama: 'M' } }] },
    })
    expect(post.status()).toBe(404)
    expect(q("SELECT COUNT(*) FROM reservas WHERE business_id=@BID AND cliente_nombre LIKE '%ZZK Sin token'")).toBe('0')
  })

  test('productos del kit fuera del catálogo y de la búsqueda; el resto sigue', async ({ request }) => {
    const lista = await (await request.get(`/api/catalog/${slug}`)).text()
    expect(lista).not.toContain('ZZK Kit 200K')
    expect(lista).not.toContain('ZZK Maillot')
    expect(lista).not.toContain('ZZK Franela 200K Damas')
    expect(lista).toContain('ZZK Bidon normal')
    // La respuesta repite la consulta en `q`: se cuenta `results`, no el texto.
    for (const nombre of ['ZZK Maillot', 'ZZK Franela', 'ZZK Kit']) {
      const r = await (await request.get(`/api/catalog/${slug}/search?q=${encodeURIComponent(nombre)}`)).json() as { results: unknown[] }
      expect(r.results, 'búsqueda ' + nombre).toHaveLength(0)
    }
  })

  test('ficha p/<id> del componente y de la franela → 404; la de un producto normal → 200', async ({ request }) => {
    const otro = Number(q("SELECT id FROM products WHERE business_id=@BID AND name='ZZK Bidon normal'"))
    expect((await request.get(`/catalogo/${slug}/p/${componenteId}`)).status()).toBe(404)
    expect((await request.get(`/catalogo/${slug}/p/${franelaId}`)).status()).toBe(404)
    expect((await request.get(`/catalogo/${slug}/p/${otro}`)).status()).toBe(200)
  })
})

test.describe('kit apagado, con vista previa', () => {
  test.beforeAll(async () => { await setKit(false); correos.length = 0 })

  test('token válido: kit visible con banda, noindex y enlaces con token', async ({ page }) => {
    const res = await page.goto(ruta(vp()), { waitUntil: 'networkidle' })
    expect(res?.status()).toBe(200)
    await expect(page.locator('[data-testid="franja-vista-previa"]')).toContainText('VISTA PREVIA · el público no ve el kit')
    await expect(page.locator('[data-telon]')).toHaveCount(0)
    expect(await robots(page)).toMatch(/noindex/)
    const hrefs = await page.locator('header a[href]').evaluateAll(els => els.map(e => e.getAttribute('href') ?? ''))
    expect(hrefs.filter(h => h.includes('/kit') || h.includes('/evento/')).every(h => h.includes('vp='))).toBe(true)
    await page.screenshot({ path: `${DIR}/vista-previa-1280.png` })
  })

  test('API del kit con token → 200', async ({ request }) => {
    expect((await request.get(`/api/public/kit-200k/${slug}?vp=${encodeURIComponent(vp())}`)).status()).toBe(200)
  })

  test('reserva de prueba: marcada [PRUEBA] y sin correo al cliente', async ({ request }) => {
    const post = await request.post(`/api/public/reservas/${slug}?vp=${encodeURIComponent(vp())}`, {
      data: { cliente_nombre: 'ZZK Cliente Prueba', cliente_telefono: '0414-5550001', cliente_cedula: 'V-12345001', cliente_correo: 'zzk1@example.com', kit_id: kitId, kits: [{ componentes_tallas: { franela_dama: 'M' } }] },
    })
    expect(post.status(), await post.text()).toBe(201)
    expect(q("SELECT cliente_nombre FROM reservas WHERE business_id=@BID AND cliente_nombre LIKE '%ZZK Cliente Prueba'")).toBe('[PRUEBA] ZZK Cliente Prueba')
    expect(correos).toHaveLength(0)
    expect(q("SELECT IFNULL(correo_estado,'null') FROM reservas WHERE business_id=@BID AND cliente_nombre LIKE '%ZZK Cliente Prueba'")).toBe('null')
  })

  test('reserva de prueba con el correo del admin del negocio: sí sale el correo', async ({ request }) => {
    const post = await request.post(`/api/public/reservas/${slug}?vp=${encodeURIComponent(vp())}`, {
      data: { cliente_nombre: 'ZZK Admin Prueba', cliente_telefono: '0414-5550002', cliente_cedula: 'V-12345002', cliente_correo: adminEmail, kit_id: kitId, kits: [{ componentes_tallas: { franela_dama: 'M' } }] },
    })
    expect(post.status(), await post.text()).toBe(201)
    expect(correos).toHaveLength(1)
  })

  test('token falso, vencido o de otra versión → 404 en página y API (fail-closed)', async ({ request }) => {
    const falso = vp().replace(/.$/, c => (c === 'A' ? 'B' : 'A'))
    for (const t of [falso, vp(0, Date.now() - 8 * 86_400_000), vp(99), 'basura']) {
      expect((await request.get(ruta(t))).status(), t.slice(0, 12)).toBe(404)
      expect((await request.get(`/api/public/kit-200k/${slug}?vp=${encodeURIComponent(t)}`)).status()).toBe(404)
      expect((await request.post(`/api/public/reservas/${slug}?vp=${encodeURIComponent(t)}`, { data: {} })).status()).toBe(404)
    }
  })

  test('panel: el admin genera el enlace firmado y abre el kit; revocar lo invalida', async ({ page }) => {
    const r = await admin.post('/api/config/kit200k/vista-previa')
    expect(r.status(), await r.text()).toBe(201)
    const { url } = await r.json() as { url: string }
    expect(url).toMatch(/\/kit\?vp=/)
    const local = url.replace(/^https?:\/\/[^/]+/, '')
    // Con CUSTOM_DOMAINS el enlace apunta al subdominio del evento (/kit): se pide con ese host.
    const host = new URL(url).host
    if (host !== new URL(BASE).host) await page.context().setExtraHTTPHeaders({ 'x-forwarded-host': host, 'x-forwarded-proto': 'https' })
    const res = await page.goto(local, { waitUntil: 'networkidle' })
    expect(res?.status()).toBe(200)
    await expect(page.locator('[data-testid="franja-vista-previa"]')).toBeVisible()
    expect((await admin.delete('/api/config/kit200k/vista-previa')).status()).toBe(200)
    expect((await page.request.get(local)).status()).toBe(404)
    q('UPDATE eventos SET preview_version=0 WHERE business_id=@BID')
  })

  test('sin sesión no se puede generar el enlace', async ({ request }) => {
    // El middleware manda las APIs de panel sin sesión a /login (307), igual que /api/config/kit200k: no se sigue la redirección.
    const r = await request.post('/api/config/kit200k/vista-previa', { maxRedirects: 0 })
    expect([307, 401, 403]).toContain(r.status())
    expect(await r.text()).not.toContain('vp=')
  })
})

test.describe('kit encendido: todo como hoy', () => {
  test.beforeAll(async () => { await setKit(true) })

  test('página sin banda ni telón; API 200 sin token; productos en catálogo', async ({ page, request }) => {
    const res = await page.goto(ruta(), { waitUntil: 'networkidle' })
    expect(res?.status()).toBe(200)
    await expect(page.locator('[data-testid="franja-vista-previa"]')).toHaveCount(0)
    await expect(page.locator('[data-telon]')).toHaveCount(0)
    expect((await request.get(`/api/public/kit-200k/${slug}`)).status()).toBe(200)
    // El catálogo cachea 60 s por negocio y este test cambió el kit por SQL (el PATCH del panel sí invalida la caché).
    await expect.poll(async () => (await request.get(`/api/catalog/${slug}`)).text(), { timeout: 75_000, intervals: [3000] }).toContain('ZZK Maillot')
    const lista = await (await request.get(`/api/catalog/${slug}`)).text()
    expect(lista).toContain('ZZK Kit 200K')
    expect((await request.get(`/catalogo/${slug}/p/${componenteId}`)).status()).toBe(200)
    // Control de la búsqueda: con el kit encendido el mismo producto SÍ aparece, así que antes lo ocultaba el filtro y no el stock.
    const r = await (await request.get(`/api/catalog/${slug}/search?q=${encodeURIComponent('ZZK Maillot')}`)).json() as { results: unknown[] }
    expect(r.results.length).toBeGreaterThan(0)
  })
})
