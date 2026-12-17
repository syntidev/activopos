/**
 * Capturas REALES de la app para la landing (rama feat/landing-novedades). Corre SOLO contra una base desechable (*_tmp) y
 * solo en los dos negocios de demostración 'zzl-cafe' y 'zzl-tienda' (scripts/seed-landing-novedades-zz.sql, nombres inventados).
 * Siembra → genera fotos ficticias (formas planas, sin fotos de stock) → recorre la app → guarda WebP en public/marketing/novedades/
 * (1440 y 390 de cada escena) y una copia a resolución completa en .doc/landing/novedades/.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3002 npx playwright test tests/landing-novedades-capturas.spec.ts --project=chromium
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { execFileSync } from 'child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import sharp from 'sharp'
import { envValue, sql } from './alta-helpers'
import { firmarOpinion, venceOpinion } from '../src/lib/opinion'

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3002'
const DB = process.env.TEST_DB ?? 'activopos'
const PUBLICO = path.join(__dirname, '..', 'public', 'marketing', 'novedades')
const DOC = path.join(__dirname, '..', '.doc', 'landing', 'novedades')

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 240_000 })

const one = (q: string): string => sql(q).split('\n')[0] ?? ''
const num = (q: string): number => Number(one(q) || '0')

let cafe = 0
let tienda = 0

/** Escudo: solo bases *_tmp y solo negocios zzl-*. */
function guard(bid: number): void {
  if (!/_tmp$/.test(DB)) throw new Error(`Este spec solo corre contra una base *_tmp (TEST_DB="${DB}")`)
  const slug = one(`SELECT catalog_slug FROM businesses WHERE id=${bid}`)
  if (!slug.startsWith('zzl-')) throw new Error(`El negocio ${bid} (${slug}) no es un negocio de demostración zzl-*`)
}

async function sesion(ctx: BrowserContext, bid: number, email: string): Promise<void> {
  guard(bid)
  const [userId, role, name] = one(`SELECT CONCAT_WS('|', id, role, name) FROM users WHERE email='${email}' AND business_id=${bid}`).split('|')
  const token = await new SignJWT({ userId: Number(userId), businessId: bid, role, name })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await ctx.clearCookies()
  await ctx.addCookies([{ name: 'activopos_session', value: token, url: BASE }])
}

async function nuevo(browser: Browser, ancho: 1440 | 390, alto?: number): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({
    baseURL: BASE, locale: 'es-VE',
    viewport: { width: ancho, height: alto ?? (ancho === 390 ? 844 : 900) },
    deviceScaleFactor: 2, hasTouch: ancho === 390, isMobile: ancho === 390,
  })
  return { ctx, page: await ctx.newPage() }
}

/** Guarda la captura: WebP (calidad 78, viewport ×2 reducido a ×1.5) para la web y WebP a ×2 para el registro. */
async function guardar(page: Page, nombre: string, clip?: { x: number; y: number; width: number; height: number }): Promise<void> {
  await page.waitForTimeout(700)
  const png = await page.screenshot({ fullPage: false, clip })
  mkdirSync(PUBLICO, { recursive: true })
  mkdirSync(DOC, { recursive: true })
  writeFileSync(path.join(DOC, `${nombre}.webp`), await sharp(png).webp({ quality: 88 }).toBuffer()) // resolución completa (×2)
  const meta = await sharp(png).metadata()
  const ancho = Math.round((meta.width ?? 2880) * 0.75)
  writeFileSync(path.join(PUBLICO, `${nombre}.webp`), await sharp(png).resize({ width: ancho }).webp({ quality: 78 }).toBuffer())
}

/* ── Fotos ficticias: ilustración plana por producto (sin fotos de stock) ── */

const FONDO = '#F6F1EA'
const plato = (comida: string): string => `<ellipse cx="400" cy="470" rx="300" ry="190" fill="#00000010"/><ellipse cx="400" cy="440" rx="300" ry="190" fill="#FFFFFF"/><ellipse cx="400" cy="440" rx="230" ry="140" fill="#F3F0EB"/>${comida}`
const taza = (liquido: string, espuma = '#E9D8C0'): string => `<ellipse cx="400" cy="610" rx="250" ry="60" fill="#00000012"/><ellipse cx="400" cy="600" rx="230" ry="52" fill="#FFFFFF"/><path d="M250 300 h300 l-30 280 q-10 30 -40 30 h-160 q-30 0 -40 -30 z" fill="#FFFFFF" stroke="#00000014" stroke-width="6"/><path d="M548 360 q90 0 80 80 q-10 70 -95 70" fill="none" stroke="#FFFFFF" stroke-width="30"/><ellipse cx="400" cy="305" rx="148" ry="34" fill="${liquido}"/><ellipse cx="400" cy="300" rx="110" ry="22" fill="${espuma}"/>`
const vaso = (color: string): string => `<ellipse cx="400" cy="650" rx="170" ry="40" fill="#00000012"/><path d="M280 200 h240 l-30 440 h-180 z" fill="#FFFFFFAA" stroke="#00000018" stroke-width="6"/><path d="M292 300 h216 l-24 330 h-168 z" fill="${color}"/><rect x="420" y="120" width="18" height="260" rx="9" fill="#E11D48" transform="rotate(12 430 250)"/>`
const prenda = (color: string): string => `<path d="M260 220 l90 -50 q50 40 100 0 l90 50 l80 110 l-70 50 l-40 -40 v330 h-320 v-330 l-40 40 l-70 -50 z" fill="${color}"/><path d="M350 170 q50 40 100 0" fill="none" stroke="#00000022" stroke-width="8"/>`
const FOTOS_CAFE: Record<string, string> = {
  cafe: taza('#7C4A2D'), capuchino: taza('#8B5A3C', '#F2E6D6'), papelon: vaso('#C9A227'), jugo: vaso('#F4B400'),
  arepa: plato(`<ellipse cx="400" cy="430" rx="150" ry="95" fill="#E8C27A"/><path d="M262 430 q138 -60 276 0" fill="#7FB069" stroke="#5E8C4A" stroke-width="10"/><ellipse cx="400" cy="420" rx="120" ry="30" fill="#F7E7B4"/>`),
  cachapa: plato(`<ellipse cx="400" cy="430" rx="170" ry="105" fill="#F2C14E"/><ellipse cx="400" cy="425" rx="110" ry="55" fill="#FFF8E7"/>`),
  empanada: plato(`<path d="M230 470 q170 -230 340 0 z" fill="#E09F3E"/><path d="M240 466 h320" stroke="#B5762A" stroke-width="14" stroke-dasharray="20 14"/>`),
  sandwich: plato(`<path d="M250 480 l150 -190 l150 190 z" fill="#F1D9A6"/><path d="M265 470 l135 -170 l135 170" fill="none" stroke="#6BA34E" stroke-width="16"/><path d="M280 455 h240" stroke="#D1495B" stroke-width="16"/>`),
  croissant: plato(`<path d="M250 470 q150 -220 300 0 q-40 -40 -70 -10 q-40 -60 -80 0 q-40 -60 -80 0 q-30 -30 -70 10 z" fill="#D9963D"/>`),
  quesillo: plato(`<ellipse cx="400" cy="440" rx="150" ry="80" fill="#F3D27A"/><ellipse cx="400" cy="420" rx="150" ry="70" fill="#FBE7A6"/><ellipse cx="400" cy="410" rx="110" ry="40" fill="#B5651D"/>`),
  torta: plato(`<path d="M270 470 l130 -150 l130 150 z" fill="#FFF3E0"/><path d="M270 470 l130 -150 l130 150" fill="none" stroke="#F5D0A9" stroke-width="18"/>`),
}
const FOTOS_TIENDA: Record<string, string> = {
  zapato: `<path d="M180 520 q20 -160 140 -190 l90 70 q80 40 200 50 q60 10 60 70 v40 h-490 z" fill="#0F766E"/><rect x="180" y="560" width="490" height="40" rx="18" fill="#1F2937"/><path d="M330 360 l60 60 M360 345 l60 60" stroke="#F1F5F9" stroke-width="12"/>`,
  zapato2: `<path d="M180 520 q20 -160 140 -190 l90 70 q80 40 200 50 q60 10 60 70 v40 h-490 z" fill="#EA580C"/><rect x="180" y="560" width="490" height="40" rx="18" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="6"/>`,
  franela: prenda('#2563EB'), chaqueta: prenda('#F59E0B'),
  short: `<path d="M260 230 h280 l40 380 h-150 l-30 -200 l-30 200 h-150 z" fill="#111827"/>`,
  termo: `<rect x="320" y="170" width="160" height="60" rx="14" fill="#334155"/><rect x="300" y="220" width="200" height="420" rx="40" fill="#14B8A6"/>`,
  chaleco: `<path d="M280 200 q120 -60 240 0 v420 q-120 40 -240 0 z" fill="#DC2626"/><rect x="330" y="300" width="50" height="140" rx="20" fill="#FEE2E2"/><rect x="420" y="300" width="50" height="140" rx="20" fill="#FEE2E2"/>`,
  gorra: `<path d="M220 460 q0 -220 200 -220 q200 0 200 220 z" fill="#7C3AED"/><path d="M560 460 q120 0 160 40 h-340 z" fill="#5B21B6"/>`,
  medias: `<path d="M330 180 h120 v300 l120 90 q30 40 -20 60 l-200 -90 z" fill="#F472B6"/>`,
  lentes: `<ellipse cx="300" cy="420" rx="120" ry="80" fill="#0EA5E9"/><ellipse cx="500" cy="420" rx="120" ry="80" fill="#0EA5E9"/><path d="M410 410 q-10 -20 -20 0" stroke="#0F172A" stroke-width="12" fill="none"/>`,
}
const svg = (cuerpo: string, fondo = FONDO): string => `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="${fondo}"/>${cuerpo}</svg>`
const portada = (a: string, b: string): string => `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="640"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="1600" height="640" fill="url(#g)"/>${Array.from({ length: 14 }, (_, i) => `<circle cx="${(i * 131) % 1600}" cy="${(i * 211) % 640}" r="${50 + (i % 4) * 30}" fill="#fff" fill-opacity="${0.05 + (i % 3) * 0.03}"/>`).join('')}</svg>`

async function fotos(bid: number, mapa: Record<string, string>, fondo: string, cover: [string, string, string]): Promise<void> {
  const dir = path.join(__dirname, '..', 'public', 'uploads', String(bid), 'zzl')
  mkdirSync(dir, { recursive: true })
  for (const [n, cuerpo] of Object.entries(mapa)) writeFileSync(path.join(dir, `${n}.webp`), await sharp(Buffer.from(svg(cuerpo, fondo))).webp({ quality: 82 }).toBuffer())
  writeFileSync(path.join(dir, `${cover[0]}.webp`), await sharp(Buffer.from(portada(cover[1], cover[2]))).webp({ quality: 80 }).toBuffer())
}

test.beforeAll(async () => {
  if (!/_tmp$/.test(DB)) throw new Error(`Este spec solo corre contra una base *_tmp (TEST_DB="${DB}")`)
  const out = execFileSync('mysql', ['-uroot', '-h127.0.0.1', '--default-character-set=utf8mb4', '-N', DB],
    { input: readFileSync(path.join(__dirname, '..', 'scripts', 'seed-landing-novedades-zz.sql')) }).toString().trim()
  ;[cafe, tienda] = out.split('\n').pop()!.split(' ').map(Number)
  guard(cafe)
  guard(tienda)
  await fotos(cafe, FOTOS_CAFE, '#F6F1EA', ['portada-cafe', '#7C2D12', '#C2410C'])
  await fotos(tienda, FOTOS_TIENDA, '#F1F5F9', ['portada-tienda', '#134E4A', '#0D9488'])
  // Caja abierta en los dos negocios (Modo Caja y cobro la exigen).
  for (const [bid, email] of [[cafe, 'cafe-admin@zzl.test'], [tienda, 'tienda-admin@zzl.test']] as const) {
    const uid = num(`SELECT id FROM users WHERE email='${email}'`)
    sql(`INSERT INTO cash_registers (business_id, cashier_id, opening_amount_bs, opening_amount_usd, rate_at_open, opened_at)
         VALUES (${bid}, ${uid}, 0, 50, 40, NOW(3))`)
  }
})

/* ── Helpers del Modo Caja / mesero ── */

async function nuevaCuentaCaja(page: Page, etiqueta: string): Promise<void> {
  await page.getByTestId('cuentas-nueva').first().click()
  await page.getByTestId('nueva-cuenta-etiqueta').fill(etiqueta)
  await page.getByTestId('nueva-cuenta-crear').click()
  await expect(page.getByTestId('cuenta-titulo')).toHaveText(etiqueta, { timeout: 15_000 })
}
async function agregarCaja(page: Page, texto: string, producto: string): Promise<void> {
  await page.getByTestId('caja-buscar').fill(texto)
  const card = page.getByTestId('caja-producto').filter({ hasText: producto }).first()
  await expect(card).toBeVisible({ timeout: 15_000 })
  await card.click()
  await page.getByTestId('caja-buscar').fill('')
}

test('Modo Caja: cuentas por mesa en la caja (1440 y 390)', async ({ browser }) => {
  const { ctx, page } = await nuevo(browser, 1440)
  try {
    await sesion(ctx, cafe, 'cafe-admin@zzl.test')
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 60_000 })
    const cuentas: Array<[string, Array<[string, string]>]> = [
      ['Mesa 2', [['marr', 'Marrón grande'], ['cachapa', 'Cachapa con queso de mano']]],
      ['Terraza 1', [['guay', 'Guayoyo'], ['empanada', 'Empanada de carne mechada'], ['empanada', 'Empanada de carne mechada']]],
      ['Para llevar Ana', [['croiss', 'Croissant jamón y queso'], ['capu', 'Capuchino']]],
      ['Mesa 4', [['arepa', 'Arepa reina pepiada'], ['arepa', 'Arepa reina pepiada'], ['papel', 'Papelón con limón'], ['jugo', 'Jugo de parchita']]],
    ]
    for (const [etiqueta, items] of cuentas) {
      await nuevaCuentaCaja(page, etiqueta)
      for (const [t, p] of items) await agregarCaja(page, t, p)
    }
    await page.waitForTimeout(1500)
    await guardar(page, 'modo-caja-1440')
  } finally { await ctx.close() }

  const m = await nuevo(browser, 390)
  try {
    await sesion(m.ctx, cafe, 'cafe-admin@zzl.test')
    await m.page.goto('/pos')
    await expect(m.page.getByTestId('modo-caja')).toBeVisible({ timeout: 60_000 })
    await m.page.waitForTimeout(1500)
    await guardar(m.page, 'modo-caja-390')
  } finally { await m.ctx.close() }
})

test('Modo mesero en tableta con Antonio (1440 y 390)', async ({ browser }) => {
  for (const ancho of [1440, 390] as const) {
    const { ctx, page } = await nuevo(browser, ancho, ancho === 1440 ? 900 : 844)
    try {
      await sesion(ctx, cafe, 'cafe-mesero@zzl.test')
      await page.goto('/mesero')
      await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 60_000 })
      const etiqueta = ancho === 1440 ? 'Mesa 6' : 'Mesa 7'
      const boton = page.getByTestId('mesero-nueva')
      if (!(await boton.isVisible())) {
        const cuentas = page.getByTestId('mesero-boton-cuentas')
        if (await cuentas.isVisible()) await cuentas.click()
        else await page.getByRole('button', { name: /^Cuentas/ }).last().click()
      }
      await boton.click()
      await page.getByTestId('nueva-cuenta-etiqueta').fill(etiqueta)
      await page.getByTestId('nueva-cuenta-crear').click()
      await expect(page.getByTestId('mesero-cuenta-titulo')).toHaveText(etiqueta)
      if (ancho === 390) await page.getByRole('button', { name: /^Productos/ }).click().catch(() => undefined)
      for (const [t, p] of [['cachapa', 'Cachapa con queso de mano'], ['marr', 'Marrón grande']] as const) {
        await page.getByTestId('caja-buscar').fill(t)
        const card = page.getByTestId('caja-producto').filter({ hasText: p }).first()
        await expect(card).toBeVisible({ timeout: 15_000 })
        await card.click()
      }
      await page.getByTestId('caja-buscar').fill('')
      if (ancho === 390) await page.getByRole('button', { name: new RegExp(`^${etiqueta} ·`) }).click().catch(() => undefined)
      // Antonio: la tarjeta del ritual del momento (sale sola en la cuenta recién abierta).
      await expect(page.getByTestId('antonio')).toHaveCount(1, { timeout: 30_000 })
      await page.waitForTimeout(4000) // que se vaya el aviso "Agregado…"
      await guardar(page, `mesero-${ancho}`)
      // La cuenta de esta vista se borra para que la siguiente vista arranque sin cuentas ajenas.
      sql(`DELETE si FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=${cafe} AND s.status='draft' AND s.draft_label='${etiqueta}'`)
      sql(`DELETE FROM sales WHERE business_id=${cafe} AND status='draft' AND draft_label='${etiqueta}'`)
    } finally { await ctx.close() }
  }
})

test('Opinión del cliente: la página del QR del ticket (1440 y 390)', async ({ browser }) => {
  guard(cafe)
  const saleId = num(`SELECT id FROM sales WHERE business_id=${cafe} AND status='paid' ORDER BY id LIMIT 1`)
  expect(saleId).toBeGreaterThan(0)
  sql(`UPDATE sales SET sold_at=NOW(3) WHERE id=${saleId}`)
  process.env.JWT_SECRET ??= envValue('JWT_SECRET')
  const tokenOpinion = firmarOpinion(saleId, venceOpinion(new Date()), 'qr')
  for (const ancho of [1440, 390] as const) {
    const { ctx, page } = await nuevo(browser, ancho)
    try {
      await page.goto(`/opina/${tokenOpinion}`)
      await expect(page.getByText(/Google/).first()).toBeVisible({ timeout: 60_000 })
      await guardar(page, `opinion-${ancho}`)
    } finally { await ctx.close() }
  }
})

test('Cobro: pago mixto con descuento por divisa en la tienda (1440 y 390)', async ({ browser }) => {
  for (const ancho of [1440, 390] as const) {
    const { ctx, page } = await nuevo(browser, ancho)
    try {
      await sesion(ctx, tienda, 'tienda-admin@zzl.test')
      await page.goto('/pos')
      const buscar = page.getByPlaceholder('Buscar producto o código...')
      await expect(buscar).toBeVisible({ timeout: 60_000 })
      for (const p of ['Zapato trail Cumbre', 'Franela técnica Ávila']) {
        await buscar.fill(p)
        await page.getByText(p, { exact: true }).first().click()
        const qty = page.getByRole('dialog', { name: new RegExp(`Cantidad para ${p}`) })
        if (await qty.isVisible().catch(() => false)) await qty.getByRole('button', { name: 'Agregar al ticket' }).click()
      }
      await buscar.fill('')
      const aviso = page.getByTestId('aviso-modos-cerrar')
      if (await aviso.isVisible().catch(() => false)) await aviso.click()
      if (ancho === 390) {
        await page.getByRole('button', { name: 'Cobrar', exact: true }).click()
        const procesar = page.getByText('Procesar Pago').first()
        await page.waitForTimeout(800)
        if (!(await page.getByRole('dialog', { name: 'Procesar Pago' }).isVisible().catch(() => false)) && await procesar.isVisible()) await procesar.click()
      } else {
        await page.getByText('Procesar Pago').first().click()
      }
      const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
      await dialog.getByRole('button', { name: 'Pago mixto' }).click()
      await dialog.getByRole('button', { name: 'Pago Móvil' }).click()
      await dialog.getByRole('button', { name: 'Zelle' }).click()
      const pm = num(`SELECT id FROM payment_methods WHERE business_id=${tienda} AND name='Pago Móvil'`)
      await dialog.getByTestId(`mixto-monto-${pm}`).fill('1600')
      await dialog.getByPlaceholder('Referencia').first().fill('004512')
      await expect(dialog.getByTestId('dd-linea')).toBeVisible({ timeout: 10_000 })
      await dialog.getByTestId('dd-aplicar').click()
      await expect(dialog.getByTestId('dd-antes-ahora')).toBeVisible()
      // Zelle cubre el resto (base divisa con 10 %): el modal queda listo para confirmar, sin "Faltan".
      const zelle = num(`SELECT id FROM payment_methods WHERE business_id=${tienda} AND name='Zelle'`)
      await dialog.getByTestId(`mixto-monto-${zelle}`).fill('63.90')
      await dialog.getByPlaceholder('Referencia').nth(1).fill('ZL-2291').catch(() => undefined)
      // Escritorio: recorte centrado en la ventana de cobro (920×900) para que se lea en la landing.
      await guardar(page, `cobro-${ancho}`, ancho === 1440 ? { x: 260, y: 0, width: 920, height: 900 } : undefined)
    } finally { await ctx.close() }
  }
})

test('Catálogo: plantillas Premium, Clásica y Carta (1440 y 390)', async ({ browser }) => {
  guard(tienda)
  guard(cafe)
  const escenas: Array<[string, number, string, string]> = [
    ['catalogo-premium', tienda, 'premium', '/catalogo-premium/zzl-tienda'],
    ['catalogo-clasica', tienda, 'generic', '/catalogo/zzl-tienda'],
    ['catalogo-carta', cafe, 'carta', '/catalogo-carta/zzl-cafe'],
  ]
  for (const [nombre, bid, plantilla, ruta] of escenas) {
    sql(`UPDATE businesses SET catalog_template='${plantilla}' WHERE id=${bid}`)
    for (const ancho of [1440, 390] as const) {
      const { ctx, page } = await nuevo(browser, ancho)
      try {
        const destino = plantilla === 'premium'
          ? `${ruta}/p/${num(`SELECT id FROM products WHERE business_id=${tienda} AND name='Zapato trail Cumbre'`)}`
          : ruta
        const r = await page.goto(destino)
        expect(r?.status(), `${destino} responde`).toBeLessThan(400)
        await page.waitForLoadState('networkidle')
        const cookies = page.getByRole('button', { name: 'Entendido' })
        if (await cookies.isVisible().catch(() => false)) await cookies.click()
        // Clásica y Carta: la portada ocupa el primer pantallazo; se baja a los productos.
        if (plantilla !== 'premium') await page.evaluate((y: number) => window.scrollTo(0, y), ancho === 1440 ? 330 : 0)
        await guardar(page, `${nombre}-${ancho}`)
      } finally { await ctx.close() }
    }
  }
  sql(`UPDATE businesses SET catalog_template='premium' WHERE id=${tienda}`)
  sql(`UPDATE businesses SET catalog_template='carta' WHERE id=${cafe}`)
})
