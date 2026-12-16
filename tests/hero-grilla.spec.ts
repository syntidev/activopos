import { test, expect, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import fs from 'fs'
import path from 'path'
import sharp from 'sharp'
import { envValue, sql } from './alta-helpers'
import { zzbAdminId, zzbId } from './helpers/own-business-carta'

/**
 * Hero en Grilla del catálogo premium. SOLO negocio de pruebas 217.
 * Correr contra una base temporal: TEST_DB=activopos_hero_tmp y el servidor
 * apuntando a la misma. Las fotos se sirven interceptadas, con un círculo al
 * centro: si algo se deforma, el círculo sale ovalado.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3105'
const BIZ = zzbId() // "ZZ B Pruebas" (zzb-pruebas); era el 217 fijo de la PC de Carlos
const ADMIN_ID = zzbAdminId() // admin de zzb-pruebas (antes el 162 fijo)
const HOME = '/catalogo-premium/zzb-pruebas'
const TIENDA = `${HOME}/tienda`
const OUT = path.join(__dirname, '..', '.doc', 'hero-grilla')
const RUTA = `/storage/tenants/${BIZ}/landing/zzb-`

const FOTOS = {
  vertical:   [900, 1600, '#274c77'],
  cuadrada:   [1000, 1000, '#7a3b2e'],
  panoramica: [2400, 800, '#2f6b3a'],
} as const

const TAMANOS = [
  { nombre: '375x812',  width: 375,  height: 812 },
  { nombre: '768x1024', width: 768,  height: 1024 },
  { nombre: '1024x768', width: 1024, height: 768 },
  { nombre: '1280x800', width: 1280, height: 800 },
]

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

let plantilla = ''
let seccionId = 0
const fotos = new Map<string, Buffer>()

const url = (n: keyof typeof FOTOS): string => `${RUTA}${n}.png`

const base = {
  title: 'Rueda sin límites', subtitle: 'Bicicletas, cascos y repuestos en Margarita',
  cta_text: 'Ver la tienda', cta_link: `${TIENDA}?t=grande`, image_url: url('panoramica'),
}
const grilla = {
  ...base, layout: 'grilla',
  tiles: [
    { image_url: url('vertical'), title: 'Cascos y protección', cta_link: `${TIENDA}?t=arriba` },
    { image_url: url('cuadrada'), title: 'Repuestos', cta_link: `${TIENDA}?t=abajo` },
  ],
}

const limpiar = (): void => { sql(`DELETE FROM landing_sections WHERE business_id=${BIZ} AND type='hero'`) }

async function sesion(page: Page): Promise<void> {
  const token = await new SignJWT({ userId: ADMIN_ID, businessId: BIZ, role: 'admin', name: 'Admin pruebas' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await page.context().addCookies([{ name: 'activopos_session', value: token, url: BASE }])
  await page.route(`**${RUTA}**`, route => {
    const nombre = /zzb-(\w+)\.png/.exec(route.request().url())?.[1] ?? ''
    return route.fulfill({ body: fotos.get(nombre), contentType: 'image/png' })
  })
}

async function guardar(page: Page, config: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch(`/api/landing-sections/${seccionId}`, { data: { config } })
  expect(res.status(), await res.text()).toBe(200)
}

async function sinDesborde(page: Page): Promise<void> {
  const sobra = await page.evaluate(() => Array.from(document.querySelectorAll('html, body, body > div'))
    .map(el => el.scrollWidth - el.clientWidth).filter(d => d > 0))
  expect(sobra).toEqual([])
}

/** Cajas de las tarjetas del hero en Grilla: la sección que contiene el h1. */
async function cajas(page: Page): Promise<{ w: number; h: number; y: number }[]> {
  return page.locator('section:has(h1) :is(a, div):has(> img)').evaluateAll(els => els.map(el => {
    const r = el.getBoundingClientRect()
    return { w: r.width, h: r.height, y: r.y }
  }))
}

async function abrir(page: Page): Promise<void> {
  await page.goto(HOME)
  await expect(page.getByRole('heading', { level: 1, name: base.title })).toBeVisible()
  await page.waitForFunction(() => Array.from(document.images).filter(i => i.src.includes('zzb-')).every(i => i.complete && i.naturalWidth > 0))
}

async function recorrer(page: Page, caso: string): Promise<void> {
  for (const t of TAMANOS) {
    await page.setViewportSize({ width: t.width, height: t.height })
    await abrir(page)
    await sinDesborde(page)
    await page.screenshot({ path: path.join(OUT, `${caso}-${t.nombre}.png`) })
  }
}

test.beforeAll(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  for (const [nombre, [w, h, color]] of Object.entries(FOTOS)) {
    const r = Math.min(w, h) * 0.28
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${color}"/>
      <circle cx="${w / 2}" cy="${h / 2}" r="${r}" fill="#f2c14e"/>
      <circle cx="${w / 2}" cy="${h / 2}" r="${r * 0.5}" fill="#fff"/>
      <rect x="12" y="12" width="${w - 24}" height="${h - 24}" fill="none" stroke="#fff" stroke-width="12"/></svg>`
    fotos.set(nombre, await sharp(Buffer.from(svg)).png().toBuffer())
  }
  limpiar()
  plantilla = sql(`SELECT catalog_template FROM businesses WHERE id=${BIZ}`)
  sql(`UPDATE businesses SET catalog_template='premium' WHERE id=${BIZ}`)
})

test.afterAll(() => {
  limpiar()
  sql(`UPDATE businesses SET catalog_template='${plantilla}' WHERE id=${BIZ}`)
})

test('un hero guardado sin layout se ve en Clásico, como siempre', async ({ page }) => {
  await sesion(page)
  const crear = await page.request.post('/api/landing-sections', { data: { type: 'hero', config: base } })
  expect(crear.status(), await crear.text()).toBe(201)
  seccionId = ((await crear.json()) as { section: { id: number } }).section.id
  expect(sql(`SELECT JSON_CONTAINS_PATH(config,'one','$.layout','$.tiles') FROM landing_sections WHERE id=${seccionId}`)).toBe('0')

  await recorrer(page, 'clasico')
  // Alturas fijas del Clásico intactas.
  for (const [width, alto] of [[375, 520], [1280, 720]]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(() => page.locator('section:has(h1)').evaluate(el => el.getBoundingClientRect().height)).toBe(alto)
  }
})

test('Grilla con 3 imágenes: sin desborde, proporciones correctas y cada tarjeta navega', async ({ page }) => {
  await sesion(page)
  await guardar(page, grilla)
  await recorrer(page, 'grilla-3')

  for (const t of [...TAMANOS, { nombre: '320x640', width: 320, height: 640 }]) {
    await page.setViewportSize({ width: t.width, height: t.height })
    await abrir(page)
    await sinDesborde(page)
    const [grande, arriba, abajo, ...resto] = await cajas(page)
    expect(resto).toEqual([])
    for (const c of [grande, arriba, abajo]) expect(c.h, t.nombre).toBeGreaterThanOrEqual(140)
    if (t.width < 768) {
      expect(grande.w / grande.h).toBeCloseTo(4 / 5, 1)
      expect(arriba.w / arriba.h).toBeCloseTo(1, 1)
      expect(arriba.y).toBe(abajo.y)
    } else {
      expect(grande.w / grande.h).toBeCloseTo(4 / 3, 1)
      expect(Math.abs(abajo.y + abajo.h - (grande.y + grande.h))).toBeLessThan(1)
      expect(arriba.w / arriba.h).toBeGreaterThan(1.25)
      expect(arriba.w / arriba.h).toBeLessThan(1.45)
    }
  }

  await page.setViewportSize({ width: 375, height: 812 })
  for (const [nombre, t] of [[/Rueda sin límites/, 'grande'], [/Cascos y protección/, 'arriba'], [/Repuestos/, 'abajo']] as const) {
    await abrir(page)
    await page.getByRole('link', { name: nombre }).click()
    await expect(page).toHaveURL(new RegExp(`/tienda\\?t=${t}`))
  }
})

test('Grilla con 1 pequeña ocupa toda la columna; sin pequeñas queda la grande sola', async ({ page }) => {
  await sesion(page)
  await guardar(page, { ...grilla, tiles: [{ image_url: '' }, grilla.tiles[1]] })
  await recorrer(page, 'grilla-1')
  const [grande, chica, ...resto] = await cajas(page)
  expect(resto).toEqual([])
  expect(Math.abs(chica.h - grande.h)).toBeLessThan(1)

  await guardar(page, { ...grilla, tiles: [] })
  await recorrer(page, 'grilla-sola')
  const sola = await cajas(page)
  expect(sola).toHaveLength(1)
  expect(sola[0].w).toBeGreaterThan(1200)
})

test('video de YouTube en Grilla: el iframe cubre la tarjeta en 16:9, sin barras', async ({ page }) => {
  await sesion(page)
  await page.route('**/www.youtube.com/**', route => route.fulfill({ body: '', contentType: 'text/html' }))
  await guardar(page, { ...grilla, video_url: 'https://youtu.be/dQw4w9WgXcQ' })
  for (const t of TAMANOS) {
    await page.setViewportSize({ width: t.width, height: t.height })
    await page.goto(HOME)
    const m = await page.locator('section:has(h1) iframe').evaluate((el: HTMLIFrameElement) => ({
      w: el.offsetWidth, h: el.offsetHeight, cw: el.parentElement?.clientWidth ?? 0, ch: el.parentElement?.clientHeight ?? 0,
    }))
    expect(m.w / m.h, t.nombre).toBeCloseTo(16 / 9, 1)
    expect(Math.abs(m.h - m.ch), t.nombre).toBeLessThanOrEqual(1)
    expect(m.w, t.nombre).toBeGreaterThanOrEqual(m.cw)
    await sinDesborde(page)
  }
})

test('Configuración: el selector muestra las dos tarjetas y guarda', async ({ page }) => {
  await sesion(page)
  await guardar(page, base)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/configuracion')
  await page.getByRole('button', { name: 'Landing', exact: true }).click()
  await expect(page.getByRole('button', { name: /Clásico/ })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: /Grilla/ }).click()
  await expect(page.getByText('Tarjeta de arriba a la derecha')).toBeVisible()
  await expect(page.getByText('Tarjeta de abajo a la derecha')).toBeVisible()
  const respuesta = page.waitForResponse(r => r.url().includes(`/api/landing-sections/${seccionId}`) && r.request().method() === 'PATCH')
  await page.getByRole('button', { name: 'Guardar' }).last().click()
  expect((await respuesta).status()).toBe(200)
  await page.getByRole('button', { name: /Grilla/ }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(OUT, 'config-1280x800.png') })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByRole('button', { name: /Grilla/ }).scrollIntoViewIfNeeded()
  await sinDesborde(page)
  await page.screenshot({ path: path.join(OUT, 'config-375x812.png') })
})

/* ── Botón por tarjeta, efecto de hover y "¿A dónde lleva?" ─────────── */

const PREMIUM = path.join(OUT, 'premium')
const PRODUCTOS = '/catalogo-premium/zzb-pruebas/productos'
const ZAPATO = 'ZZB Zapato Trote'

const heroGuardado = (): { tiles: { cta_link?: string }[] } =>
  JSON.parse(sql(`SELECT config FROM landing_sections WHERE id=${seccionId}`))

test('cada tarjeta con link muestra su botón; sin link no hay botón', async ({ page }) => {
  fs.mkdirSync(PREMIUM, { recursive: true })
  await sesion(page)
  await guardar(page, {
    ...grilla, cta_text: '',
    tiles: [{ ...grilla.tiles[0], cta_text: 'Ver cascos' }, grilla.tiles[1]],
  })
  for (const t of TAMANOS) {
    await page.setViewportSize({ width: t.width, height: t.height })
    await abrir(page)
    await sinDesborde(page)
    const links = page.locator('section:has(h1) a')
    await expect(links).toHaveCount(3)
    await expect(links.nth(0)).toContainText('Ver más')
    await expect(links.nth(1)).toContainText('Ver cascos')
    await expect(links.nth(2)).toContainText('Ver más')
    // Texto y botón caben enteros dentro de su tarjeta.
    for (let i = 0; i < 3; i++) {
      const fuera = await links.nth(i).evaluate(a => {
        const c = a.getBoundingClientRect()
        const s = a.querySelector('svg')?.parentElement?.getBoundingClientRect()
        const h = a.querySelector('h1, h2')?.getBoundingClientRect()
        return !s || s.left < c.left || s.right > c.right || s.bottom > c.bottom || (h ? h.top < c.top : false)
      })
      expect(fuera, `${t.nombre} tarjeta ${i}`).toBe(false)
    }
    if (t.width === 375 || t.width === 1280) await page.screenshot({ path: path.join(PREMIUM, `grilla-${t.width}.png`) })
  }

  // Hover: la tarjeta sube 2 px, la foto crece y la flecha avanza.
  const tarjeta = page.locator('section:has(h1) a').nth(1)
  const transforms = () => tarjeta.evaluate(a => [a, a.querySelector('img'), a.querySelector('svg')]
    .map(el => (el ? getComputedStyle(el).transform : '')))
  await tarjeta.hover()
  await expect.poll(transforms).toEqual(['matrix(1, 0, 0, 1, 0, -2)', 'matrix(1.06, 0, 0, 1.06, 0, 0)', 'matrix(1, 0, 0, 1, 4, 0)'])
  await page.screenshot({ path: path.join(PREMIUM, 'grilla-1280-hover.png') })

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(transforms).toEqual(['none', 'none', 'none'])
  await page.emulateMedia({ reducedMotion: 'no-preference' })

  // Foco por teclado visible.
  await page.mouse.move(0, 0)
  await page.locator('section:has(h1) a').nth(0).focus()
  await page.keyboard.press('Tab')
  await expect(tarjeta).toBeFocused()
  await expect(tarjeta).toHaveCSS('outline-color', 'rgb(29, 78, 216)')

  await guardar(page, { ...grilla, cta_link: '', cta_text: '', tiles: [{ ...grilla.tiles[0], cta_link: '' }] })
  await abrir(page)
  await expect(page.locator('section:has(h1) a')).toHaveCount(0)
  await expect(page.locator('section:has(h1)')).not.toContainText('Ver más')
})

test('"¿A dónde lleva?": cada tipo arma su link y el catálogo filtra', async ({ page }) => {
  const [catId, categoria] = sql(`SELECT c.id, c.name FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=6684 AND p.business_id=${BIZ}`).split('\t')
  sql(`UPDATE products SET name='${ZAPATO}', subcategory='Trote', description='Liviano.\nDeportes: Running' WHERE id=6684 AND business_id=${BIZ}`)
  sql(`UPDATE categories SET active=1 WHERE id=${catId} AND business_id=${BIZ}`)
  sql(`DELETE FROM brands WHERE business_id=${BIZ}`)
  sql(`INSERT INTO brands (business_id,name,search_term,\`order\`,visible) VALUES (${BIZ},'ZZB Veloz','Zapato Trote',0,1)`)

  await sesion(page)
  await guardar(page, grilla)
  await page.setViewportSize({ width: 1280, height: 900 })

  const abrirFormulario = async () => {
    await page.goto('/configuracion')
    await page.getByRole('button', { name: 'Landing', exact: true }).click()
    await expect(page.getByText('Tarjeta de arriba a la derecha')).toBeVisible()
    await expect(page.getByLabel('¿A dónde lleva?')).toHaveCount(3)
  }
  const selector = () => page.getByLabel('¿A dónde lleva?').nth(1) // tarjeta de arriba
  const guardarFormulario = async () => {
    const respuesta = page.waitForResponse(r => r.url().includes(`/api/landing-sections/${seccionId}`) && r.request().method() === 'PATCH')
    await page.getByRole('button', { name: 'Guardar' }).last().click()
    expect((await respuesta).status()).toBe(200)
  }

  const casos: { tipo: string; elegir: () => Promise<void>; link: string; resumen: string; solo: string }[] = [
    {
      tipo: 'categoria', link: `${PRODUCTOS}?categoria=${encodeURIComponent(categoria)}&sub=Trote`, resumen: `Lleva a: ${categoria} › Trote`, solo: ZAPATO,
      elegir: async () => {
        await page.getByLabel('Categoría', { exact: true }).selectOption(categoria)
        await page.getByLabel('Subcategoría (opcional)').selectOption('Trote')
      },
    },
    {
      tipo: 'marca', link: `${PRODUCTOS}?buscar=Zapato%20Trote`, resumen: 'Lleva a: Marca › ZZB Veloz', solo: ZAPATO,
      elegir: async () => { await page.getByLabel('Marca', { exact: true }).selectOption({ label: 'ZZB Veloz' }) },
    },
    {
      tipo: 'deporte', link: `${PRODUCTOS}?deporte=running`, resumen: 'Lleva a: Deporte › Running', solo: ZAPATO,
      elegir: async () => {
        const deporte = page.getByLabel('Deporte', { exact: true })
        // Solo se ofrecen deportes que tienen productos.
        await expect(deporte.locator('option')).toHaveText(['Elige un deporte', 'Running'])
        await deporte.selectOption('running')
      },
    },
    {
      tipo: 'busqueda', link: `${PRODUCTOS}?buscar=Crispy`, resumen: 'Lleva a: Búsqueda de “Crispy”', solo: 'Crispy',
      elegir: async () => { await page.getByLabel('Qué buscar').fill('Crispy') },
    },
  ]

  for (const caso of casos) {
    await abrirFormulario()
    await selector().selectOption(caso.tipo)
    await caso.elegir()
    await expect(page.getByText(caso.resumen, { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Probar enlace' }).nth(1)).toHaveAttribute('href', caso.link)
    await guardarFormulario()
    expect(heroGuardado().tiles[0].cta_link).toBe(caso.link)

    // Al reabrir, el selector se posiciona solo.
    await abrirFormulario()
    await expect(selector()).toHaveValue(caso.tipo)

    await page.goto(caso.link)
    await expect(page.locator('article h2', { hasText: caso.solo }).first()).toBeVisible()
    // Solo quedan los que coinciden: el filtro se aplicó.
    await expect.poll(async () => (await page.locator('article h2').allTextContents()).filter(n => !n.includes(caso.solo))).toEqual([])
  }

  // La tarjeta de la portada navega al destino guardado.
  await page.goto(HOME)
  await page.getByRole('link', { name: /Cascos y protección/ }).click()
  await expect(page).toHaveURL(/productos\?buscar=Crispy/)

  // Un link escrito a mano se abre como "Link libre".
  await guardar(page, { ...grilla, tiles: [{ ...grilla.tiles[0], cta_link: `${TIENDA}?t=a-mano` }, grilla.tiles[1]] })
  await abrirFormulario()
  await expect(selector()).toHaveValue('libre')

  // El menú nativo no sale en capturas: se despliega como lista solo para la foto.
  const desplegar = () => selector().evaluate((s: HTMLSelectElement) => { s.size = s.options.length; s.style.height = 'auto'; s.scrollIntoView({ block: 'center' }) })
  await desplegar()
  await page.screenshot({ path: path.join(PREMIUM, 'formulario-1280.png') })
  await page.setViewportSize({ width: 375, height: 812 })
  await desplegar()
  await sinDesborde(page)
  await page.screenshot({ path: path.join(PREMIUM, 'formulario-375.png') })
})
