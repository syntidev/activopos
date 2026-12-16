/**
 * Impresión del Modo Caja (rama feat/pos-impresion): barra de acciones de la cuenta (Marchar · Imprimir ▾ · ⋯), COMANDA
 * sin precios, ANULADO, CUENTA con total $ y Bs, interruptor "cuenta junto con la comanda", REIMPRESIÓN y code page.
 * Corre en el tenant propio "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts); nunca toca 33, 55 ni 87.
 * Sin QZ Tray en la nube: el equipo no tiene impresora térmica, así que cada papel sale por el respaldo del navegador
 * (una ventana con el texto plano de los papeles): es el MISMO layout que se codifica a ESC/POS.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/pos-impresion.spec.ts
 */
import { test, expect, type Page } from '@playwright/test'
import path from 'path'
import { sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { apiCaja, BASE, ensureCajaTenant, loginCaja, purgeCajaTenant, seedMenu, setModo, type CajaTenant } from './helpers/modo-caja'
import { calcularMarcha, claveLinea } from '../src/lib/comanda'
import { encodeText, encodeTicket, layoutSaleTicket, renderPreview } from '../src/lib/printing/escpos'
import { layoutAnulado, layoutComanda, layoutCuenta, trabajosMarcha } from '../src/lib/printing/comanda-layout'
import { DEFAULT_PRINT_SETTINGS, type ThermalTicketData } from '../src/types/thermal'
import type { ComandaImpresa, ComandaLineaEntrada, CuentaImpresion } from '../src/types/comanda'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

const CAPTURAS = path.join(__dirname, '__capturas__')

/* ── Lógica pura: formato del buffer ESC/POS ──────────────────────────────────────────────────────────────────── */

const L = (product_name: string, cantidad: number, prep: boolean, variante: string | null = null, id = 1, vid: number | null = null): ComandaLineaEntrada => ({
  clave: claveLinea(id, vid), product_name, impreso: variante ?? product_name, cantidad, peso: false, prep,
})

const cuentaBase = (lineas: ComandaLineaEntrada[], previo = {}): ComandaImpresa => {
  const r = calcularMarcha(lineas, previo)
  return { numero: 1, at: '2026-12-15T21:11:00', etiqueta: 'Mesa 4', usuario: 'Willmary', nota: 'sin cebolla', nuevas: r.nuevas, anuladas: r.anuladas }
}

const lineasMesa = (): ComandaLineaEntrada[] => [
  L('Ración de Papas', 1, true, null, 1),
  L('Smash Burger', 2, true, null, 2),
  L('Extra', 1, false, 'Huevo', 3, 31),
  L('Coca Cola', 2, false, null, 4),
  L('Delivery Zona 1', 1, false, null, 5),
]

const ascii = (b: Uint8Array): string => Array.from(b).map(c => (c >= 0x20 && c <= 0x7E ? String.fromCharCode(c) : '·')).join('')
const contiene = (b: Uint8Array, seq: number[]): boolean => {
  for (let i = 0; i + seq.length <= b.length; i++) if (seq.every((v, j) => b[i + j] === v)) return true
  return false
}

test('F01 — comanda: sin precios, sin categorías sin preparación, extras bajo su plato, nota, letra doble', () => {
  for (const paper of ['58mm', '80mm'] as const) {
    const c = cuentaBase(lineasMesa())
    const texto = renderPreview(layoutComanda(c, paper), paper)
    expect(texto).toContain('COMANDA')
    expect(texto).toContain('MESA 4')
    expect(texto).toContain('Usuario: Willmary')
    expect(texto).toContain('2 X SMASH BURGER')
    expect(texto).toMatch(/2 X SMASH BURGER\n {2}\+ Huevo/) // el extra va debajo de SU plato
    expect(texto).toContain('> sin cebolla')
    expect(texto).not.toMatch(/\$|Bs\./) // sin un solo precio
    expect(texto).not.toMatch(/COCA|DELIVERY/i) // bebidas y delivery no van a cocina
    const bytes = encodeTicket(layoutComanda(c, paper), { codepage: 'cp858', openDrawer: false })
    expect(contiene(bytes, [0x1D, 0x21, 0x11])).toBe(true) // GS ! 0x11: platos en letra doble
    expect(bytes.includes(0x24)).toBe(false) // ningún "$" en el buffer
    expect(ascii(bytes)).toContain('SMASH BURGER')
  }
})

test('F02 — marchar dos veces solo imprime lo nuevo; bajar o quitar lo marchado produce ANULADO', () => {
  const primera = calcularMarcha(lineasMesa(), {})
  expect(primera.platosNuevos).toBe(3)
  // Sin cambios: nada que marchar.
  const igual = calcularMarcha(lineasMesa(), primera.marchado)
  expect(igual.nuevas).toHaveLength(0)
  expect(igual.anuladas).toHaveLength(0)
  // Una Smash más y un Huevo más: solo eso.
  const mas = lineasMesa().map(l => (l.product_name === 'Smash Burger' ? { ...l, cantidad: 3 } : l.impreso === 'Huevo' ? { ...l, cantidad: 2 } : l))
  const segunda = calcularMarcha(mas, primera.marchado)
  expect(segunda.nuevas).toEqual([{ plato: { cantidad: 1, nombre: 'Smash Burger', peso: false }, para: 'Smash Burger', extras: [{ cantidad: 1, nombre: 'Huevo', peso: false }] }])
  expect(segunda.platosNuevos).toBe(1)
  // Quitar las papas ya marchadas y bajar la Smash de 3 a 1: papel ANULADO con esas líneas.
  const menos = mas.filter(l => l.product_name !== 'Ración de Papas').map(l => (l.product_name === 'Smash Burger' ? { ...l, cantidad: 1 } : l))
  const tercera = calcularMarcha(menos, segunda.marchado)
  expect(tercera.nuevas).toHaveLength(0)
  expect(tercera.anuladas).toEqual(expect.arrayContaining([
    { cantidad: 2, nombre: 'Smash Burger', peso: false, extra: false },
    { cantidad: 1, nombre: 'Ración de Papas', peso: false, extra: false },
  ]))
  const anulado: ComandaImpresa = { numero: 3, at: '2026-12-15T21:30:00', etiqueta: 'Mesa 4', usuario: 'Willmary', nota: null, nuevas: [], anuladas: tercera.anuladas }
  const texto = renderPreview(layoutAnulado(anulado, '80mm'), '80mm')
  expect(texto).toContain('*** ANULADO ***')
  expect(texto).toContain('2 X SMASH BURGER')
  expect(texto).toContain('1 X RACIÓN DE PAPAS')
  expect(texto).not.toContain('$')
})

const cuentaEjemplo: CuentaImpresion = {
  etiqueta: 'Mesa 4', usuario: 'Willmary', at: '2026-12-15T21:11:00',
  lineas: [
    { cantidad: 2, nombre: 'Smash Burger', peso: false, subtotal_usd: 16, extra: false },
    { cantidad: 1, nombre: 'Huevo', peso: false, subtotal_usd: 1, extra: true },
    { cantidad: 2, nombre: 'Coca Cola', peso: false, subtotal_usd: 4, extra: false },
  ],
  subtotal_usd: 21, descuento_usd: 0, cargo_usd: 0, iva_usd: 0, total_usd: 21, total_bs: 21 * 412.5, rate: 412.5,
}

test('F03 — cuenta: total $ y Bs con la tasa, subtotal por línea, "Documento no fiscal"', () => {
  for (const paper of ['58mm', '80mm'] as const) {
    const texto = renderPreview(layoutCuenta(cuentaEjemplo, 'Café ConBike', '', paper), paper)
    expect(texto).toContain('CUENTA')
    expect(texto).toMatch(/2 x Smash Burger +\$16\.00/)
    expect(texto).toMatch(/ {2}\+ Huevo +\$1\.00/)
    expect(texto).toMatch(/TOTAL \$: +\$21\.00/)
    expect(texto).toMatch(/TOTAL Bs: +Bs\. 8,662\.50/) // 21 × 412.50
    expect(texto).toMatch(/Tasa BCV: +412\.50$/m)   // 2 decimales, sin hora (Carlos, 2026-12-16)
    expect(texto).toContain('Documento no fiscal')
    for (const linea of texto.split('\n')) expect(linea.length).toBeLessThanOrEqual(paper === '58mm' ? 32 : 48)
  }
})

test('F04 — interruptor "cuenta junto con la comanda": dos trabajos; apagado, uno', () => {
  const comanda = cuentaBase(lineasMesa())
  const base = { comanda, negocio: 'Café ConBike', encabezado: '', paper: '80mm' as const, codepage: 'cp858' as const }
  const con = trabajosMarcha({ ...base, cuenta: cuentaEjemplo })
  const sin = trabajosMarcha({ ...base, cuenta: null })
  expect(con.cocina.length + con.caja.length).toBe(2)
  expect(sin.cocina.length + sin.caja.length).toBe(1)
  // Cada trabajo es un papel completo: empieza con ESC @ y termina con corte (GS V 66 0).
  for (const b of [...con.cocina, ...con.caja]) {
    expect(Array.from(b.slice(0, 2))).toEqual([0x1B, 0x40])
    expect(Array.from(b.slice(-4))).toEqual([0x1D, 0x56, 0x42, 0x00])
  }
  expect(ascii(con.caja[0])).toContain('Documento no fiscal')
})

test('F05 — acentos y ñ codificados en CP858 y CP850; por defecto sin acentos (ascii), en 58 y 80 mm', () => {
  expect(DEFAULT_PRINT_SETTINGS.codepage).toBe('ascii')
  expect(Array.from(encodeText('Café Atendió ñ ¡Hola!', 'ascii')).map(c => String.fromCharCode(c)).join('')).toBe('Cafe Atendio n Hola!')
  const esperado = [0xA4, 0xA0, 0x82, 0xA1, 0xA2, 0xA3, 0xA5, 0xE0, 0xB5, 0x90]
  expect(encodeText('ñáéíóúÑÓÁÉ', 'cp858')).toEqual(esperado)
  expect(encodeText('ñáéíóúÑÓÁÉ', 'cp850')).toEqual(esperado)
  expect(encodeText('Llevar · Dani', 'cp858')).not.toContain(0x3F) // el punto medio de la etiqueta existe en la página (0xFA)
  // NFD (acento suelto, como llega a veces desde un teclado móvil) se normaliza antes de codificar: "RACIÓN" no sale roto.
  for (const paper of ['58mm', '80mm'] as const) {
    const c = cuentaBase([{ ...L('Ración de Papas', 1, true), impreso: 'Ración de Papas' }, L('Piña Colada', 1, true, null, 9)])
    const bytes = encodeTicket(layoutComanda(c, paper), { codepage: 'cp858', openDrawer: false })
    expect(Array.from(bytes.slice(0, 5))).toEqual([0x1B, 0x40, 0x1B, 0x74, 19]) // ESC t 19 = PC858
    expect(contiene(bytes, [0x52, 0x41, 0x43, 0x49, 0xE0, 0x4E])).toBe(true) // RACIÓN
    expect(contiene(bytes, [0x50, 0x49, 0xA5, 0x41])).toBe(true) // PIÑA
    expect(bytes.includes(0x3F)).toBe(false) // ningún "?" de carácter fuera de la página
  }
})

test('F06 — reimpresión: comanda, cuenta y ticket salen con "REIMPRESIÓN"', () => {
  const c = cuentaBase(lineasMesa())
  expect(renderPreview(layoutComanda(c, '80mm', true), '80mm')).toContain('*** REIMPRESIÓN ***')
  expect(renderPreview(layoutCuenta(cuentaEjemplo, 'X', '', '80mm', true), '80mm')).toContain('*** REIMPRESIÓN ***')
  const ticket: ThermalTicketData = {
    business: { name: 'ZZ', rif: null, address: null, phone: null, footer: null, logo_url: null, catalog_slug: null, paper: null },
    print: DEFAULT_PRINT_SETTINGS,
    flags: { show_description: false, show_bs: true, show_foreign: true, foreign_format: 'usd', show_address: false, show_phone: false, show_customer_data: false, show_rif: false, show_cashier_name: false, show_bcv_rate: false, show_payment_method: false },
    sale: { ticket_number: 'T-1', sold_at: null, cashier_name: 'A', client_name: null, client_phone: null, total_usd: 1, total_bs: 400, rate: 400, items: [], payments: [] },
  }
  expect(renderPreview(layoutSaleTicket(ticket, '80mm', { reimpresion: true }), '80mm')).toContain('*** REIMPRESIÓN ***')
  expect(renderPreview(layoutSaleTicket(ticket, '80mm'), '80mm')).not.toContain('REIMPRESI')
  // El byte de "Ó" en CP858 dentro del encabezado de la copia.
  expect(contiene(encodeTicket(layoutComanda(c, '58mm', true), { codepage: 'cp858', openDrawer: false }), [0x52, 0x45, 0x49, 0x4D, 0x50, 0x52, 0x45, 0x53, 0x49, 0xE0, 0x4E])).toBe(true)
})

/* ── E2E sobre el tenant ZZ ───────────────────────────────────────────────────────────────────────────────────── */

let t: CajaTenant
let abriCaja = false

const buscar = (page: Page) => page.getByTestId('caja-buscar')

async function abrirCaja(page: Page): Promise<void> {
  sql(`DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft')`)
  sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND status='draft'`)
  await page.goto('/pos')
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
  await expect(buscar(page)).toBeVisible()
}

async function agregar(page: Page, texto: string, producto: string): Promise<void> {
  await buscar(page).fill(texto)
  const card = page.getByTestId('caja-producto').filter({ hasText: producto }).first()
  await expect(card).toBeVisible({ timeout: 10_000 })
  await card.click()
}

async function etiquetar(page: Page, etiqueta: string): Promise<void> {
  await page.getByTestId('cuenta-titulo').click()
  await page.getByTestId('cuenta-etiqueta').fill(etiqueta)
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByTestId('cuenta-titulo')).toHaveText(etiqueta)
}

/** Marchar abre el respaldo del navegador (sin QZ en la nube): devuelve el texto de cada papel. */
async function marcharYLeer(page: Page): Promise<string[]> {
  const popup = page.waitForEvent('popup', { timeout: 15_000 })
  await page.getByTestId('cuenta-marchar').click()
  const w = await popup
  await w.waitForLoadState()
  const papeles = await w.locator('pre[data-papel]').allInnerTexts()
  await w.close()
  return papeles
}

test.describe('E2E', () => {
  test.beforeAll(async () => {
    t = ensureCajaTenant()
    purgeCajaTenant(t.businessId)
    setModo(t.businessId, true)
    const api = await apiCaja(t)
    await seedMenu(api, t.businessId)
    // Solo en ZZ: hamburguesas y acompañantes van a cocina; bebidas y extras no.
    sql(`UPDATE categories SET requires_preparation=1 WHERE business_id=${t.businessId} AND name IN ('Hamburguesas','Acompañantes')`)
    abriCaja = await openOwnCashRegister(api)
    await api.get('/api/pos/cuentas')
    await api.dispose()
  })

  test.afterAll(async () => {
    if (abriCaja) {
      const api = await apiCaja(t)
      await closeOwnCashRegister(api)
      await api.dispose()
    }
    purgeCajaTenant(t.businessId)
    setModo(t.businessId, false)
  })

  test.beforeEach(async ({ page }) => { await loginCaja(page, t) })

  for (const [ancho, alto] of [[1440, 900], [768, 1024], [390, 844]] as const) {
    test(`B${ancho} — barra de la cuenta: Marchar · Imprimir ▾ · ⋯; sin "Mover · Dividir" ni estados`, async ({ page }) => {
      await page.setViewportSize({ width: ancho, height: alto })
      await abrirCaja(page)
      await agregar(page, 'smash', 'Smash Burger')
      await buscar(page).fill('huevo')
      await page.getByTestId('aviso-extra').getByRole('button', { name: /Huevo/ }).click()
      await agregar(page, 'coca', 'Coca Cola')
      if (ancho < 768) await page.getByTestId('tab-cuenta').dispatchEvent('click')
      await etiquetar(page, 'Mesa 4')
      const barra = page.getByTestId('cuenta-barra')
      await expect(barra).toBeVisible()
      await expect(page.getByTestId('cuenta-marchar')).toHaveText(/Marchar 1/, { timeout: 10_000 })
      await expect(page.getByTestId('cuenta-imprimir')).toBeVisible()
      await expect(page.getByTestId('cuenta-mas')).toBeVisible()
      await expect(page.getByText('Mover · Dividir')).toHaveCount(0)
      const panel = page.getByTestId('panel-cuenta')
      await expect(panel.locator('select')).toHaveCount(0)
      for (const estado of ['En preparación', 'En camino', 'Cerrada']) await expect(panel.getByText(estado, { exact: true })).toHaveCount(0)
      // Los tres controles en UNA fila y con toque de 44 px.
      const cajas = await Promise.all(['cuenta-marchar', 'cuenta-imprimir', 'cuenta-mas'].map(id => page.getByTestId(id).boundingBox()))
      for (const c of cajas) { expect(c).not.toBeNull(); expect(c?.height ?? 0).toBeGreaterThanOrEqual(44) }
      expect(new Set(cajas.map(c => Math.round(c?.y ?? 0))).size).toBe(1)
      const desborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(desborde).toBeLessThanOrEqual(0)
      // Menú ⋯: mover, dividir (Separar cuenta, rama feat/separar-cuenta), anular en rojo.
      await page.getByTestId('cuenta-mas').click()
      const mas = page.getByRole('menu', { name: 'Más acciones' })
      await expect(mas.getByRole('menuitem', { name: 'Mover / renombrar' })).toBeVisible()
      await expect(mas.getByRole('menuitem', { name: /Dividir cuenta/ })).toBeEnabled()
      await expect(mas.getByRole('menuitem', { name: 'Anular cuenta' })).toBeVisible()
      await page.keyboard.press('Escape')
      await page.getByTestId('cuenta-imprimir').click()
      const imp = page.getByRole('menu', { name: 'Imprimir' })
      await expect(imp.getByRole('menuitem', { name: 'Cuenta para el cliente' })).toBeEnabled()
      await expect(imp.getByRole('menuitem', { name: 'Reimprimir última comanda' })).toBeDisabled()
      await page.waitForTimeout(300) // el menú termina de entrar (animación) antes de la captura
      if (ancho !== 768) await page.screenshot({ path: path.join(CAPTURAS, `impresion-barra-${ancho}-menu.png`) })
      await page.keyboard.press('Escape')
      if (ancho !== 768) await page.screenshot({ path: path.join(CAPTURAS, `impresion-barra-${ancho}.png`) })
    })
  }

  test('E01 — marchar: comanda sin precios; segunda marcha solo lo nuevo; quitar lo marchado imprime ANULADO', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await abrirCaja(page)
    await agregar(page, 'smash', 'Smash Burger')
    await buscar(page).fill('huevo')
    await page.getByTestId('aviso-extra').getByRole('button', { name: /Huevo/ }).click()
    await agregar(page, 'papas', 'Papas Rústicas')
    await agregar(page, 'coca', 'Coca Cola')
    await etiquetar(page, 'Llevar · Dani')
    await expect(page.getByTestId('cuenta-marchar')).toHaveText(/Marchar 2/, { timeout: 10_000 })

    const [comanda] = await marcharYLeer(page)
    expect(comanda).toContain('COMANDA')
    expect(comanda).toContain('LLEVAR · DANI')
    expect(comanda).toMatch(/1 X SMASH BURGER\n {2}\+ Huevo/)
    expect(comanda).toMatch(/1 X PAPAS\s+RÚSTICAS/) // en 58 mm la letra doble parte la línea
    expect(comanda).not.toMatch(/\$|Bs\.|COCA/)
    await expect(page.getByTestId('cuenta-marchado')).toContainText('Marchado 1 vez')
    await expect(page.getByTestId('cuenta-marchar')).toHaveCount(0) // nada pendiente

    // Una Smash más: "Marchar 1" y la segunda comanda trae SOLO esa.
    await page.getByRole('button', { name: 'Agregar uno de Smash Burger' }).click()
    await expect(page.getByTestId('cuenta-marchar')).toHaveText(/Marchar 1/)
    const [segunda] = await marcharYLeer(page)
    expect(segunda).toMatch(/1 X SMASH BURGER/)
    expect(segunda).not.toContain('PAPAS')
    expect(segunda).not.toContain('Huevo')
    await expect(page.getByTestId('cuenta-marchado')).toContainText('Marchado 2 veces')

    // Quitar las papas ya marchadas: el papel es ANULADO.
    await page.getByRole('button', { name: 'Eliminar Papas Rústicas' }).click()
    await expect(page.getByTestId('cuenta-marchar')).toHaveText(/^\s*Marchar\s*$/)
    const [anulado] = await marcharYLeer(page)
    expect(anulado).toContain('*** ANULADO ***')
    expect(anulado).toMatch(/1 X PAPAS\s+RÚSTICAS/)
    await expect(page.getByTestId('cuenta-marchado')).toContainText('Marchado 3 veces')

    // Reimprimir la última comanda: encabezado REIMPRESIÓN.
    await page.getByTestId('cuenta-imprimir').click()
    const popup = page.waitForEvent('popup')
    await page.getByRole('menuitem', { name: 'Reimprimir última comanda' }).click()
    const w = await popup
    await expect(w.locator('pre[data-papel]').first()).toContainText('*** REIMPRESIÓN ***')
    await w.close()

    // La bitácora guarda cada marcha (sin schema): 3 filas para este borrador.
    const draftId = sql(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label='Llevar · Dani'`)
    expect(Number(sql(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${t.businessId} AND action='pos_comanda_marchada' AND model_id=${draftId}`))).toBe(3)
  })

  test('E02 — con el interruptor encendido marchar saca dos papeles: comanda y cuenta', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const api = await apiCaja(t)
    expect((await api.patch('/api/config/print', { data: { cuenta_con_comanda: true } })).status()).toBe(200)
    try {
      await abrirCaja(page)
      await agregar(page, 'beef', 'Beef Burger')
      await agregar(page, 'coca', 'Coca Cola')
      await etiquetar(page, 'Mesa 7')
      await expect(page.getByTestId('cuenta-marchar')).toHaveText(/Marchar 1/, { timeout: 10_000 })
      const papeles = await marcharYLeer(page)
      expect(papeles).toHaveLength(2)
      expect(papeles[0]).toContain('COMANDA')
      expect(papeles[0]).not.toContain('$')
      expect(papeles[1]).toContain('CUENTA')
      expect(papeles[1]).toMatch(/1 x Beef Burger +\$9\.50/)
      expect(papeles[1]).toMatch(/1 x Coca Cola +\$2\.00/)
      expect(papeles[1]).toMatch(/TOTAL \$: +\$11\.50/)
      expect(papeles[1]).toMatch(/TOTAL Bs: +Bs\. [\d,]+\.\d{2}/)
      expect(papeles[1]).toContain('Documento no fiscal')
      // Imprimir la cuenta otra vez: el servidor la marca como REIMPRESIÓN (ya salió con la comanda). Sin térmica en este
      // equipo, Imprimir ▾ › Cuenta usa el PDF de "corte de consumo" de siempre (respaldo sin regresión).
      await page.getByTestId('cuenta-imprimir').click()
      const resp = page.waitForResponse(r => r.url().includes('/comanda') && r.request().method() === 'POST')
      await page.getByRole('menuitem', { name: 'Cuenta para el cliente' }).click()
      expect((await (await resp).json() as { reimpresion: boolean }).reimpresion).toBe(true)
    } finally {
      await api.patch('/api/config/print', { data: { cuenta_con_comanda: false } })
      await api.dispose()
    }
  })

  test('E03 — API: alcance del tenant y validación', async () => {
    const api = await apiCaja(t)
    expect((await api.get('/api/pos/cuentas/999999999/comanda')).status()).toBe(404)
    expect((await api.post('/api/pos/cuentas/abc/comanda', { data: { accion: 'cuenta', items: [] } })).status()).toBe(400)
    const draft = await api.post('/api/pos/drafts', { data: { items: [] } })
    const { draft: d } = await draft.json() as { draft: { id: number } }
    expect((await api.post(`/api/pos/cuentas/${d.id}/comanda`, { data: { accion: 'marchar', items: [], etiqueta: '' } })).status()).toBe(400)
    const vacio = await api.post(`/api/pos/cuentas/${d.id}/comanda`, { data: { accion: 'marchar', items: [], etiqueta: 'Mesa 9' } })
    expect((await vacio.json() as { comanda: unknown }).comanda).toBeNull()
    await api.delete(`/api/pos/drafts/${d.id}`)
    await api.dispose()
  })
})
