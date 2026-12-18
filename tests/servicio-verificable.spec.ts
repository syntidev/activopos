/**
 * Servicio verificable (rama fix/servicio-verificable, órdenes de Carlos del 2026-12-17):
 *  1. "Si abrí la cuenta, ya vengo de estar con el cliente": ningún ritual de "abrir" pide saludar, tampoco en negocios que
 *     ya aplicaron la plantilla vieja (sus filas dicen "Saluda y preséntate"); lo escrito a mano por el dueño no se toca.
 *  2. "Si todos dan a la acción de que lo hicieron, no hay forma de validarlo": el «Hecho» del mesero es su lista personal y
 *     no suma; los reconocimientos y la «Mesa perfecta» salen de lo verificable (venta sugerida cobrada, postres vendidos,
 *     opinión y confirmación del cliente en /opina).
 * Tenant de pruebas "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts) con usuarios ZZ. Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/servicio-verificable.spec.ts
 */
import { test, expect, type APIRequestContext, type Browser } from '@playwright/test'
import { request as pwRequest } from '@playwright/test'
import { SignJWT } from 'jose'
import fs from 'fs'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, purgeCajaTenant, seedMenu, type CajaTenant, type Menu } from './helpers/modo-caja'
import { firmarOpinion } from '../src/lib/opinion'
import { elegirPreguntas } from '../src/lib/servicio/verificado'
import { preguntaDeRitual, textoEnTrato } from '../src/lib/servicio/momentos'
import type { DesempenoEquipoDTO, MetricasPersona, MiTurnoDTO, ServicioContexto } from '../src/types/servicio'

// lib/opinion lee el secreto al firmar (no al importar): el mismo JWT_SECRET del servidor de pruebas.
process.env.JWT_SECRET = envValue('JWT_SECRET')

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

const CAPTURAS = path.join(__dirname, '__capturas__')
const GOOGLE = 'https://g.page/r/ZZverificable/review'
const USUARIOS = [
  { email: 'zzcaja-verif-mario@example.test', nombre: 'ZZ Mesero Mario', rol: 'mesero' },
  { email: 'zzcaja-verif-paula@example.test', nombre: 'ZZ Mesera Paula', rol: 'mesero' },
] as const
const LEGADO_COMIDA = 'Saluda y preséntate'
const LEGADO_TIENDA = 'Saluda y pregunta qué busca'
const LEGADO_TIENDA_USO = 'Pregunta para qué uso lo necesita'
const A_MANO = 'ZZ Saluda con la frase de la casa'

let t: CajaTenant
let mario = 0
let paula = 0
let menu: Menu
const R: Record<string, number> = {}

const one = (q: string): string => sql(q).split('\n')[0] ?? ''
const DIA_MS = 86_400_000
const hoyKey = (): string => new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10)
const sumar = (key: string, d: number): string => new Date(Date.parse(`${key}T00:00:00Z`) + d * DIA_MS).toISOString().slice(0, 10)
function lunes(key: string): string {
  const d = new Date(`${key}T00:00:00Z`).getUTCDay()
  return sumar(key, -((d + 6) % 7))
}
const SEMANA = lunes(sumar(lunes(hoyKey()), -7))
const utc = (key: string, hora: string): string => new Date(Date.parse(`${key}T${hora}:00Z`) + 4 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')
const EN_SEMANA = utc(sumar(SEMANA, 2), '20:00')
const ANTES = utc(sumar(SEMANA, -14), '10:00')
const ahora = (): string => new Date(Date.now() - 60_000).toISOString().slice(0, 19).replace('T', ' ')

let ticket = 0
const PRECIO: Record<number, number> = {}
function venta(at: string, atendio: number, draft: number, productos: number[]): number {
  assertCajaTenant(t.businessId)
  const total = productos.reduce((a, p) => a + PRECIO[p], 0)
  const n = `ZZV-${Date.now() % 100000}-${++ticket}`
  sql(`INSERT INTO sales (business_id, cashier_id, ticket_number, status, origin, total_usd, total_bs, rate_used, sold_at, created_at, updated_at, atencion_draft_id, atencion_label, atendio_id)
       VALUES (${t.businessId}, ${t.adminId}, '${n}', 'paid', 'pos', ${total}, ${total * 40}, 40, '${at}', '${at}', '${at}', ${draft}, 'ZZ Mesa ${draft}', ${atendio})`)
  const id = Number(one(`SELECT id FROM sales WHERE business_id=${t.businessId} AND ticket_number='${n}'`))
  sql(productos.map(p => `INSERT INTO sale_items (sale_id, product_id, product_name, sale_mode, unit_label, quantity, price_per_unit_usd, subtotal_usd, subtotal_bs, rate_used)
       SELECT ${id}, id, name, 'unit', 'und', 1, ${PRECIO[p]}, ${PRECIO[p]}, ${PRECIO[p] * 40}, 40 FROM products WHERE id=${p} AND business_id=${t.businessId}`).join(';\n'))
  return id
}
function opinion(saleId: number, rating: number, atendio: number, at: string): void {
  sql(`INSERT INTO customer_feedback (business_id, sale_id, rating, mesa, atendio_id, origen, created_at)
       VALUES (${t.businessId}, ${saleId}, ${rating}, 'ZZ Mesa', ${atendio}, 'qr', '${at}')`)
}
/** Marca un ritual en una cuenta; `cliente` = lo que respondió el cliente en /opina (null = no se le preguntó). */
function check(user: number, cuenta: number, ritual: string, estado: 'hecho' | 'omitido', at: string, cliente: boolean | null = null): number {
  const momento = one(`SELECT momento FROM servicio_rituales WHERE id=${R[ritual]}`)
  const texto = one(`SELECT texto FROM servicio_rituales WHERE id=${R[ritual]}`)
  sql(`INSERT INTO servicio_checks (business_id, cuenta_id, cuenta_etiqueta, ritual_id, ritual_texto, momento, estado, user_id, cliente_confirma, created_at, updated_at)
       VALUES (${t.businessId}, ${cuenta}, 'ZZ Mesa ${cuenta}', ${R[ritual]}, '${texto}', '${momento}', '${estado}', ${user}, ${cliente === null ? 'NULL' : cliente ? 1 : 0}, '${at}', '${at}')`)
  return Number(one(`SELECT MAX(id) FROM servicio_checks WHERE business_id=${t.businessId} AND cuenta_id=${cuenta}`))
}
function sugerencia(user: number, cuenta: number, tipo: string, producto: number, resultado: string, at: string): void {
  sql(`INSERT INTO servicio_sugerencias (business_id, user_id, cuenta_id, cuenta_etiqueta, tipo, producto_id, producto_nombre, franja, resultado, precio_usd, created_at, updated_at)
       VALUES (${t.businessId}, ${user}, ${cuenta}, 'ZZ Mesa ${cuenta}', '${tipo}', ${producto}, 'ZZ prod', 'noche', '${resultado}', ${PRECIO[producto]}, '${at}', '${at}')`)
}

let tiposCategoria: Record<string, string> = {}
function settings(servicio: Record<string, unknown> = {}): void {
  assertCajaTenant(t.businessId)
  const s = {
    pos_modo_cuentas: true, pos_modo_mesero: true,
    opinion: { activo: true, qr_ticket: true, google_url: GOOGLE },
    servicio_tips: {
      activo: true, chequeo_min: 5, quieta_min: 25, max_por_cuenta: 10, usuarios_off: [], tipos_categoria: tiposCategoria,
      combina_activo: true, soporte_min: 3, confianza_min: 25, equipo_min_opiniones: 3, ...servicio,
    },
  }
  sql(`UPDATE businesses SET settings='${JSON.stringify(s)}' WHERE id=${t.businessId}`)
}

async function token(userId: number, role: string, name: string): Promise<string> {
  assertCajaTenant(t.businessId)
  return new SignJWT({ userId, businessId: t.businessId, role, name })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function api(userId: number, role: string, name: string): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(userId, role, name)}` } })
}

function rituales(filas: Array<[clave: string, texto: string, momento: string]>): void {
  assertCajaTenant(t.businessId)
  sql(`DELETE FROM servicio_rituales WHERE business_id=${t.businessId}`)
  filas.forEach(([clave, texto, momento], i) => {
    sql(`INSERT INTO servicio_rituales (business_id, texto, momento, activo, orden, created_at, updated_at) VALUES (${t.businessId}, '${texto}', '${momento}', 1, ${i}, '${ANTES}', '${ANTES}')`)
    R[clave] = Number(one(`SELECT MAX(id) FROM servicio_rituales WHERE business_id=${t.businessId} AND texto='${texto}'`))
  })
}

function limpiar(): void {
  assertCajaTenant(t.businessId)
  const bid = t.businessId
  sql(`DELETE FROM customer_feedback WHERE business_id=${bid}`)
  sql(`DELETE FROM servicio_sugerencias WHERE business_id=${bid}`)
  sql(`DELETE FROM servicio_checks WHERE business_id=${bid}`)
  sql(`DELETE FROM servicio_rituales WHERE business_id=${bid}`)
  sql(`DELETE FROM notifications WHERE business_id=${bid} AND type IN ('servicio_semana','opinion_baja')`)
  purgeCajaTenant(bid)
}

/** Entre pruebas: ventas, opiniones y medición del tenant ZZ (la carta se conserva). */
function limpiarVentas(): void {
  assertCajaTenant(t.businessId)
  const bid = t.businessId
  sql(`DELETE FROM customer_feedback WHERE business_id=${bid}`)
  sql(`DELETE FROM servicio_sugerencias WHERE business_id=${bid}`)
  sql(`DELETE FROM servicio_checks WHERE business_id=${bid}`)
  const ventas = sql(`SELECT id FROM sales WHERE business_id=${bid}`).split('\n').filter(Boolean)
  if (ventas.length > 0) {
    sql(`DELETE FROM sale_items WHERE sale_id IN (${ventas.join(',')})`)
    sql(`DELETE FROM sales WHERE business_id=${bid}`)
  }
}

test.beforeAll(async () => {
  t = ensureCajaTenant()
  limpiar()
  tiposCategoria = {}
  settings()
  for (const u of USUARIOS) {
    sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
         SELECT ${t.businessId}, '${u.nombre}', '${u.email}', '!no-login', '${u.rol}', NOW(3)
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${u.email}')`)
  }
  const idDe = (email: string): number => Number(one(`SELECT id FROM users WHERE email='${email}' AND business_id=${t.businessId}`))
  ;[mario, paula] = USUARIOS.map(u => idDe(u.email))
  const dueno = await apiCaja(t)
  menu = await seedMenu(dueno, t.businessId)
  await dueno.dispose()
  Object.assign(PRECIO, { [menu.smash]: 8, [menu.beef]: 9, [menu.coca]: 2, [menu.papas]: 3.5 })
  // Las papas hacen de postre en esta carta de pruebas (el dueño lo elige en Configuración › Servicio).
  tiposCategoria = { [one(`SELECT category_id FROM products WHERE id=${menu.papas}`)]: 'postre' }
  settings()
})

test.afterAll(() => {
  if (!t) return
  limpiar()
  assertCajaTenant(t.businessId)
  sql(`UPDATE businesses SET settings='{}' WHERE id=${t.businessId}`)
})

/* ── 1. Nada de "saludar" al abrir ── */

test('V01 — plantilla vieja ya aplicada (comida y tienda): al abrir nadie pide saludar; lo escrito a mano y la DB intactos', async () => {
  rituales([
    ['saludo', LEGADO_COMIDA, 'abrir'], ['agua', 'Lleva agua y servilletas', 'abrir'],
    ['tienda', LEGADO_TIENDA, 'abrir'], ['uso', LEGADO_TIENDA_USO, 'primer_plato'],
    ['mano', A_MANO, 'abrir'],
  ])
  const ver = async (): Promise<ServicioContexto> => {
    const m = await api(mario, 'mesero', 'ZZ Mesero Mario')
    try {
      const r = await m.get('/api/servicio/contexto')
      expect(r.status()).toBe(200)
      return await r.json() as ServicioContexto
    } finally { await m.dispose() }
  }
  settings()
  const tu = await ver()
  const abrir = tu.rituales.filter(r => r.momento === 'abrir').map(r => r.texto)
  expect(abrir).toEqual(['Ofrece algo de tomar mientras deciden', 'Lleva agua y servilletas', 'Pregunta para qué uso lo necesita', A_MANO])
  // Ningún ritual de plantilla pide saludar; solo el que escribió el dueño a mano (se respeta letra por letra).
  expect(tu.rituales.filter(r => /salud/i.test(r.texto)).map(r => r.texto)).toEqual([A_MANO])
  expect(tu.rituales.find(r => r.momento === 'primer_plato')?.texto).toBe('Confirma modelo, talla o compatibilidad')

  settings({ asistente_version: 'asistente' })
  const usted = await ver()
  expect(usted.rituales.filter(r => r.momento === 'abrir').map(r => r.texto))
    .toEqual(['Ofrezca algo de tomar mientras deciden', 'Lleve agua y servilletas', 'Pregunte para qué uso lo necesita', A_MANO])
  settings()

  // Configuración muestra lo mismo que el equipo; la DB no se tocó por SQL (se corrige al guardar Configuración).
  const dueno = await apiCaja(t)
  const cfg = await (await dueno.get('/api/servicio/config')).json() as { rituales: Array<{ texto: string }> }
  expect(cfg.rituales.map(r => r.texto)).not.toContain(LEGADO_COMIDA)
  expect(one(`SELECT texto FROM servicio_rituales WHERE id=${R.saludo}`)).toBe(LEGADO_COMIDA)
  await dueno.dispose()

  // Función pura: el texto viejo en usted también se traduce, y el de "para qué uso" solo cambia si sigue en primer producto.
  expect(textoEnTrato('Salude y preséntese', 'tu', 'abrir')).toBe('Ofrece algo de tomar mientras deciden')
  expect(textoEnTrato(LEGADO_TIENDA_USO, 'tu', 'abrir')).toBe(LEGADO_TIENDA_USO)
  expect(textoEnTrato(A_MANO, 'usted', 'abrir')).toBe(A_MANO)
})

async function nuevaCuenta(browser: Browser, etiqueta: string): Promise<void> {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1194, height: 834 }, hasTouch: true })
  await ctx.addCookies([{ name: 'activopos_session', value: await token(mario, 'mesero', 'ZZ Mesero Mario'), url: BASE }])
  const page = await ctx.newPage()
  try {
    await page.goto('/mesero')
    await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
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
    await expect(page.getByTestId('antonio')).toHaveCount(1, { timeout: 15_000 })
    await expect(page.getByTestId('antonio-texto')).toHaveText('Ofrece algo de tomar mientras deciden')
    await expect(page.getByTestId('antonio')).not.toContainText(/salud/i)
    fs.mkdirSync(CAPTURAS, { recursive: true })
    await page.screenshot({ path: path.join(CAPTURAS, 'servicio-verificable-abrir-1194.png') })
  } finally {
    await ctx.close()
  }
}

test('V02 — al abrir una cuenta en la tableta (plantilla vieja aplicada) la tarjeta no dice "saluda"', async ({ browser }) => {
  rituales([['saludo', LEGADO_COMIDA, 'abrir'], ['agua', 'Lleva agua y servilletas', 'abrir']])
  settings()
  await nuevaCuenta(browser, 'ZZ Mesa Verif')
})

/* ── 2. La medición solo cuenta lo verificable ── */

const persona = (d: DesempenoEquipoDTO, id: number): MetricasPersona => {
  const p = d.personas.find(x => x.user_id === id)
  if (!p) throw new Error(`Falta la persona ${id}`)
  return p
}

test('V03 — marcar «Hecho» en todo no gana nada; sugerencias cobradas y confirmación del cliente sí', async () => {
  limpiarVentas()
  settings()
  rituales([
    ['agua', 'Lleva agua y servilletas', 'abrir'], ['postre', 'Ofrece postre o café', 'plato_fuerte'],
    ['chequeo', 'Pasa a preguntar cómo está todo', 'chequeo'], ['despedida', 'Despídete e invítalos a volver', 'cobrada'],
  ])
  const W = EN_SEMANA
  // Mario: todo «Hecho» en sus 3 mesas, opinión 5 en dos (no llega al mínimo de 3 para "Mejor servicio"), sin sugerencias
  // ni confirmación del cliente y sin postre en la venta. Antes de esta rama ganaba "Mesa perfecta" y "Más postres".
  for (const cuenta of [970101, 970102, 970103]) {
    const v = venta(W, mario, cuenta, [menu.smash])
    for (const r of ['agua', 'postre', 'chequeo', 'despedida']) check(mario, cuenta, r, 'hecho', W)
    if (cuenta !== 970103) opinion(v, 5, mario, W)
  }
  // Paula: no marca casi nada. P1: el postre que sugirió el asistente está en la venta cobrada, opinión 5.
  // P2: el cliente confirmó en /opina que pasaron a preguntar, opinión 5. P3: el cliente dijo que NO (aunque esté «Hecho»), opinión 5.
  const p1 = venta(W, paula, 970201, [menu.smash, menu.papas])
  sugerencia(paula, 970201, 'postre', menu.papas, 'agregada', W); opinion(p1, 5, paula, W)
  const p2 = venta(W, paula, 970202, [menu.beef])
  check(paula, 970202, 'chequeo', 'hecho', W, true); opinion(p2, 5, paula, W)
  const p3 = venta(W, paula, 970203, [menu.beef])
  check(paula, 970203, 'postre', 'hecho', W, false); sugerencia(paula, 970203, 'bebida', menu.coca, 'agregada', W); opinion(p3, 5, paula, W)

  const dueno = await apiCaja(t)
  const d = await (await dueno.get(`/api/reports/servicio-equipo?semana=${SEMANA}`)).json() as DesempenoEquipoDTO
  const M = persona(d, mario)
  expect(M.rituales).toEqual({ hechos: 12, ahora_no: 0 }) // lo marcado se ve (informativo)…
  expect(M.verificado).toEqual({ confirmados: 0, negados: 0 })
  expect(M.postres).toBe(0)
  expect(M.mesas_perfectas).toBe(0) // …pero no suma
  expect(d.reconocimientos.filter(r => r.user_id === mario)).toEqual([])

  const P = persona(d, paula)
  expect(P.verificado).toEqual({ confirmados: 1, negados: 1 })
  // P3 tiene la bebida "agregada" con el toque pero no está en la venta: no se cobró, no cuenta.
  expect(P.sugerencias).toEqual({ mostradas: 2, agregadas: 2, cobradas: 1, generado: { usd: 3.5, bs: 140 } })
  expect(P.postres).toBe(1)
  expect(P.mesas_perfectas).toBe(2) // P1 (sugerencia cobrada) y P2 (cliente confirmó); P3 no: el cliente dijo que no
  const de = (tipo: string): number[] => d.reconocimientos.filter(r => r.tipo === tipo).map(r => r.user_id)
  expect(de('mesa_perfecta')).toEqual([paula])
  expect(de('postres')).toEqual([paula])
  expect(d.reconocimientos.find(r => r.tipo === 'postres')?.titulo).toBe('Más postres vendidos')
  expect(de('mejor_servicio')).toEqual([paula]) // 3 opiniones (mínimo 3); Mario solo 2

  // Cruce con la DB: confirmaciones del cliente de Paula y mesas de Mario con todo «Hecho» y opinión ≥ 4.
  expect(Number(one(`SELECT COUNT(*) FROM servicio_checks WHERE business_id=${t.businessId} AND user_id=${paula} AND cliente_confirma=1`))).toBe(P.verificado.confirmados)
  expect(Number(one(`SELECT COUNT(*) FROM sales s JOIN customer_feedback f ON f.sale_id=s.id WHERE s.business_id=${t.businessId} AND s.atendio_id=${mario} AND f.rating>=4`))).toBe(2)

  // CSV de incentivos: lo verificado primero; lo marcado al final, rotulado informativo.
  const csv = (await (await dueno.get(`/api/reports/servicio-equipo?semana=${SEMANA}&formato=csv`)).text()).replace(/^\uFEFF/, '').trim().split(/\r\n/)
  const cab = csv[0].split(';')
  expect(cab.indexOf('Mesas perfectas')).toBeLessThan(cab.indexOf('Rituales marcados Hecho (informativo)'))
  const fila = (nombre: string): Record<string, string> => {
    const f = (csv.find(l => l.includes(nombre)) ?? '').split(';')
    return Object.fromEntries(cab.map((c, i) => [c, f[i] ?? '']))
  }
  expect(fila('ZZ Mesero Mario')['Mesas perfectas']).toBe('0')
  expect(fila('ZZ Mesero Mario')['Rituales marcados Hecho (informativo)']).toBe('12')
  expect(fila('ZZ Mesero Mario').Reconocimientos).toBe('')
  expect(fila('ZZ Mesera Paula')['Mesas perfectas']).toBe('2')
  expect(fila('ZZ Mesera Paula')['Sugerencias cobradas']).toBe('1')
  await dueno.dispose()

  // "Mi turno" de Mario: en los reconocimientos de la semana pasada no aparece.
  const m = await api(mario, 'mesero', 'ZZ Mesero Mario')
  const mt = await (await m.get('/api/servicio/mi-turno?periodo=semana')).json() as MiTurnoDTO
  expect(mt.reconocimientos.semana).toBe(SEMANA)
  expect(mt.reconocimientos.lista.some(r => r.user_id === mario)).toBe(false)
  await m.dispose()
})

test('V04 — los avisos del dueño no usan lo marcado: un ritual "Hecho" 12 de 12 no dispara nada; 5 "no" del cliente sí', async () => {
  const dueno = await apiCaja(t)
  const avisos = async (): Promise<Array<{ tipo: string; detalle: string }>> =>
    (await (await dueno.get('/api/servicio/avisos')).json() as { avisos: Array<{ tipo: string; detalle: string }> }).avisos
  // Semana sembrada en V03 está fuera de los 7 días del aviso: sembramos hoy.
  const hoy = ahora()
  for (let i = 0; i < 5; i++) check(mario, 970300 + i, 'postre', 'hecho', hoy, null)
  expect((await avisos()).some(a => a.tipo === 'ritual')).toBe(false)
  sql(`UPDATE servicio_checks SET cliente_confirma=0 WHERE business_id=${t.businessId} AND cuenta_id BETWEEN 970300 AND 970304`)
  const r = (await avisos()).find(a => a.tipo === 'ritual')
  expect(r?.detalle).toContain('«Ofrece postre o café»')
  expect(r?.detalle).toMatch(/dijeron que sí en 0 de \d+ respuestas/)
  sql(`DELETE FROM servicio_checks WHERE business_id=${t.businessId} AND cuenta_id BETWEEN 970300 AND 970304`)
  await dueno.dispose()
})

/* ── /opina: confirmación del cliente, opcional, sin nombres, Google a todos ── */

test('V05 — preguntas de la mesa: salen de los rituales marcados, máx. 2, nunca el texto del mesero', () => {
  const p = elegirPreguntas([
    { id: 1, ritual_texto: 'Lleva agua y servilletas', momento: 'abrir' },
    { id: 2, ritual_texto: 'Ofrece postre o café', momento: 'plato_fuerte' },
    { id: 3, ritual_texto: 'Pasa a preguntar cómo está todo', momento: 'chequeo' },
    { id: 4, ritual_texto: 'Despídete e invítalos a volver', momento: 'cobrada' },
  ])
  expect(p).toEqual([{ id: 2, texto: '¿Te ofrecieron postre o café?' }, { id: 3, texto: '¿Pasaron a preguntarte cómo estaba todo?' }])
  // Un ritual escrito a mano en un momento que el cliente no nota no se pregunta; en plato fuerte, una pregunta genérica.
  expect(preguntaDeRitual('ZZ Revisa el baño', 'marchar')).toBeNull()
  expect(preguntaDeRitual('ZZ Ofrece la torta del día', 'plato_fuerte')).toBe('¿Te ofrecieron postre o algo de tomar?')
  expect(elegirPreguntas([{ id: 9, ritual_texto: '<script>ZZ</script>', momento: 'abrir' }])).toEqual([])
})

async function ventaHoy(cuenta: number): Promise<{ saleId: number; token: string; checks: number[] }> {
  const at = ahora()
  const saleId = venta(at, paula, cuenta, [menu.smash, menu.papas])
  const checks = [check(paula, cuenta, 'postre', 'hecho', at), check(paula, cuenta, 'chequeo', 'hecho', at), check(paula, cuenta, 'agua', 'hecho', at)]
  return { saleId, token: firmarOpinion(saleId, new Date(Date.now() + 7 * DIA_MS), 'qr'), checks }
}

test('V06 — /opina: con 1★ sin responder se envía igual y Google sale; con 5★ el "sí" queda como verificado', async ({ browser }) => {
  limpiarVentas()
  settings()
  rituales([
    ['agua', 'Lleva agua y servilletas', 'abrir'], ['postre', 'Ofrece postre o café', 'plato_fuerte'],
    ['chequeo', 'Pasa a preguntar cómo está todo', 'chequeo'],
  ])
  fs.mkdirSync(CAPTURAS, { recursive: true })

  // 1★ sin tocar las preguntas: se guarda, Google se ofrece antes y después, ninguna confirmación queda guardada.
  const a = await ventaHoy(970401)
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  await page.goto(`/opina/${a.token}`)
  await expect(page.getByTestId('opinion-form')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('opinion-google')).toBeVisible()
  await page.getByTestId('opinion-cara-1').click()
  await expect(page.getByTestId(`opinion-pregunta-${a.checks[0]}`)).toContainText('¿Te ofrecieron postre o café?')
  await expect(page.getByTestId(`opinion-pregunta-${a.checks[1]}`)).toContainText('¿Pasaron a preguntarte cómo estaba todo?')
  await expect(page.locator('[data-testid^="opinion-pregunta-"][data-testid$="-si"]')).toHaveCount(2) // máx. 2
  await expect(page.locator('body')).not.toContainText('ZZ Mesera Paula') // sin nombres del personal
  await expect(page.locator('body')).not.toContainText(/premio|descuento|cup[oó]n/i) // sin incentivos
  await page.screenshot({ path: path.join(CAPTURAS, 'servicio-verificable-opina-390.png'), fullPage: true })
  await page.getByTestId('opinion-enviar').click()
  await expect(page.getByTestId('opinion-gracias')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('opinion-google')).toBeVisible()
  expect(one(`SELECT rating FROM customer_feedback WHERE sale_id=${a.saleId}`)).toBe('1')
  expect(one(`SELECT COUNT(*) FROM servicio_checks WHERE business_id=${t.businessId} AND cuenta_id=970401 AND cliente_confirma IS NOT NULL`)).toBe('0')

  // 5★ y "Sí" a la pregunta del postre: solo ese ritual queda confirmado.
  const b = await ventaHoy(970402)
  await page.goto(`/opina/${b.token}`)
  await page.getByTestId('opinion-cara-5').click()
  await expect(page.getByTestId('opinion-google')).toBeVisible()
  await page.getByTestId(`opinion-pregunta-${b.checks[0]}-si`).click()
  await page.getByTestId('opinion-enviar').click()
  await expect(page.getByTestId('opinion-gracias')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('opinion-google')).toBeVisible()
  expect(one(`SELECT cliente_confirma FROM servicio_checks WHERE id=${b.checks[0]}`)).toBe('1')
  expect(one(`SELECT cliente_confirma FROM servicio_checks WHERE id=${b.checks[1]}`)).toBe('NULL')
  await ctx.close()

  // "Mi turno" de hoy de Paula: 1 confirmado, mesa perfecta (5★ + confirmación) y postre vendido en las dos mesas.
  const m = await api(paula, 'mesero', 'ZZ Mesera Paula')
  const mt = await (await m.get('/api/servicio/mi-turno?periodo=hoy')).json() as MiTurnoDTO
  expect(mt.yo.verificado).toEqual({ confirmados: 1, negados: 0 })
  expect(mt.yo.mesas_perfectas).toBe(1)
  expect(mt.yo.postres).toBe(2)
  expect(mt.yo.rituales.hechos).toBe(6)
  await m.dispose()
})

test('V07 — API pública: ids de otra mesa se ignoran, más de 2 respuestas es 400, la tableta no pregunta', async () => {
  const a = await ventaHoy(970501)
  const ajeno = check(mario, 970599, 'postre', 'hecho', ahora())
  const pub = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { 'x-real-ip': '10.97.5.1' } })
  const tres = await pub.post(`/api/public/opinion/${a.token}`, { data: { rating: 4, confirmaciones: [{ id: a.checks[0], si: true }, { id: a.checks[1], si: true }, { id: a.checks[2], si: true }] } })
  expect(tres.status()).toBe(400)
  const ok = await pub.post(`/api/public/opinion/${a.token}`, { data: { rating: 4, confirmaciones: [{ id: ajeno, si: true }, { id: a.checks[2], si: true }, ] } })
  expect(ok.status()).toBe(201)
  expect(one(`SELECT cliente_confirma FROM servicio_checks WHERE id=${ajeno}`)).toBe('NULL') // otra mesa
  expect(one(`SELECT cliente_confirma FROM servicio_checks WHERE id=${a.checks[2]}`)).toBe('NULL') // no estaba entre sus 2 preguntas
  await pub.dispose()

  // "Pásale la tableta": el dispositivo es del local, no se pregunta nada.
  const b = await ventaHoy(970502)
  const dueno = await apiCaja(t)
  const r = await dueno.get(`/api/opinion/token?sale=${b.saleId}`)
  expect(r.status()).toBe(200)
  const j = await r.json() as { token: string; publica: { preguntas?: unknown[] } }
  expect(j.publica.preguntas ?? []).toEqual([])
  const pub2 = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { 'x-real-ip': '10.97.5.2' } })
  expect((await pub2.post(`/api/public/opinion/${j.token}`, { data: { rating: 5, confirmaciones: [{ id: b.checks[0], si: true }] } })).status()).toBe(201)
  expect(one(`SELECT cliente_confirma FROM servicio_checks WHERE id=${b.checks[0]}`)).toBe('NULL')
  await pub2.dispose()
  await dueno.dispose()
})
