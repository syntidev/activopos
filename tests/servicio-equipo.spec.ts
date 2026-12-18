/**
 * Servicio inteligente F4 (rama feat/servicio-equipo): "Mi turno", reconocimientos semanales, panel del dueño
 * (Reportes › Desempeño del servicio, exportable) y resumen semanal en Notificaciones.
 * Tenant de pruebas "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts) con usuarios ZZ. Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/servicio-equipo.spec.ts
 *
 * Semana sembrada = la última semana cerrada (lunes a domingo, hora de Caracas), miércoles 20:00. Rituales activos:
 * R1 abrir, R2 plato_fuerte (ofrecer postre), R3 cobrada. Papas = categoría tipo postre; Coca = bebida.
 * Servicio verificable (fix/servicio-verificable): lo marcado «Hecho» se ve pero no suma; cuenta lo que el cliente confirma
 * en /opina (servicio_checks.cliente_confirma), la sugerencia cobrada y el postre vendido.
 *  ZZ Mesero Leo  A1 990101 $20 · R1 R2 R3 hechos · opinión 5 · postre sugerido AGREGADO y cobrado (Papas $3.50) → mesa perfecta
 *                 A2 990102 $10 · R1 hecho, R2 "Ahora no" · opinión 4 · devolución aprobada $4 · combina Coca MOSTRADA
 *                 A3 990103 $12 · R1 R2 hechos · el cliente dijo que NO a R2 · opinión 5 · bebida Coca AGREGADA ($2) → NO perfecta
 *                 + aviso del sistema "quieta" hecho (no es ritual: no cuenta) + venta ANULADA $52 (no cuenta)
 *                 → marcados 6 hechos / 1 ahora no · verificado 0 sí / 1 no · sugerencias 2 de 3, 2 cobradas, $5.50
 *                   · opinión 4.67 (3) · mesas 3 · neto $38 · postres vendidos 1 (A1) · bebidas 2 · mesas perfectas 1
 *  ZZ Mesera Ana  B1 990201 $15 · R1 R2 R3 · el cliente confirmó R2 · opinión 5 → mesa perfecta
 *                 B2 990202 $9 · R1 · opinión 5 (solo marcado: no es perfecta) · B3 990203 $9 · opinión 5
 *                 → opinión 5.0 (3) · verificado 1 sí · postres 0 · mesas perfectas 1
 *  ZZ Cajera Ivi  C1 990301 $30 · R1 · C2 990302 $5 · opinión 2 (1 sola: no llega al mínimo de 3)
 * Reconocimientos esperados: Mejor servicio = Ana · Más postres vendidos = Leo · Mesa perfecta = Leo y Ana.
 * Hoy: Leo C 990111 $8 · R1 hecho · opinión 3. Ana: un ritual hoy (Leo no debe verlo).
 */
import { test, expect, type APIRequestContext } from '@playwright/test'
import { request as pwRequest } from '@playwright/test'
import { SignJWT } from 'jose'
import fs from 'fs'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, purgeCajaTenant, seedMenu, type CajaTenant, type Menu } from './helpers/modo-caja'
import type { DesempenoEquipoDTO, MetricasPersona, MiTurnoDTO } from '../src/types/servicio'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

const CAPTURAS = path.join(__dirname, '__capturas__')
const USUARIOS = [
  { email: 'zzcaja-equipo-leo@example.test', nombre: 'ZZ Mesero Leo', rol: 'mesero' },
  { email: 'zzcaja-equipo-ana@example.test', nombre: 'ZZ Mesera Ana', rol: 'mesero' },
  { email: 'zzcaja-equipo-ivi@example.test', nombre: 'ZZ Cajera Ivi', rol: 'cashier' },
] as const

let t: CajaTenant
let leo = 0
let ana = 0
let ivi = 0
let menu: Menu
let r1 = 0
let r2 = 0
let r3 = 0
let tiposCategoria: Record<string, string> = {}

const one = (q: string): string => sql(q).split('\n')[0] ?? ''
const DIA_MS = 86_400_000

/* ── Fechas del negocio (Caracas = UTC-4, sin horario de verano) ── */
const hoyKey = (): string => new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10)
const sumar = (key: string, d: number): string => new Date(Date.parse(`${key}T00:00:00Z`) + d * DIA_MS).toISOString().slice(0, 10)
function lunes(key: string): string {
  const d = new Date(`${key}T00:00:00Z`).getUTCDay()
  return sumar(key, -((d + 6) % 7))
}
const SEMANA = lunes(sumar(lunes(hoyKey()), -7))
/** "YYYY-MM-DD HH:MM" hora de Caracas → literal SQL UTC. */
const utc = (key: string, hora: string): string => new Date(Date.parse(`${key}T${hora}:00Z`) + 4 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')
const EN_SEMANA = utc(sumar(SEMANA, 2), '20:00')
const ANTES = utc(sumar(SEMANA, -14), '10:00')

let ticket = 0
const PRECIO: Record<number, number> = {}
/** Venta ZZ (1 unidad por producto; total = suma de líneas) atendida por `atendio` y nacida del borrador `draft`. */
function venta(at: string, atendio: number, draft: number, productos: number[], estado = 'paid'): number {
  assertCajaTenant(t.businessId)
  const total = productos.reduce((a, p) => a + PRECIO[p], 0)
  const n = `ZZE-${++ticket}`
  sql(`INSERT INTO sales (business_id, cashier_id, ticket_number, status, origin, total_usd, total_bs, rate_used, sold_at, created_at, updated_at, atencion_draft_id, atencion_label, atendio_id)
       VALUES (${t.businessId}, ${t.adminId}, '${n}', '${estado}', 'pos', ${total}, ${total * 40}, 40, '${at}', '${at}', '${at}', ${draft}, 'ZZ Mesa ${draft}', ${atendio})`)
  const id = Number(one(`SELECT id FROM sales WHERE business_id=${t.businessId} AND ticket_number='${n}'`))
  sql(productos.map(p => `INSERT INTO sale_items (sale_id, product_id, product_name, sale_mode, unit_label, quantity, price_per_unit_usd, subtotal_usd, subtotal_bs, rate_used)
       SELECT ${id}, id, name, 'unit', 'und', 1, ${PRECIO[p]}, ${PRECIO[p]}, ${PRECIO[p] * 40}, 40 FROM products WHERE id=${p} AND business_id=${t.businessId}`).join(';\n'))
  return id
}
function opinion(saleId: number, rating: number, atendio: number, at: string): void {
  sql(`INSERT INTO customer_feedback (business_id, sale_id, rating, mesa, atendio_id, origen, created_at)
       VALUES (${t.businessId}, ${saleId}, ${rating}, 'ZZ Mesa', ${atendio}, 'qr', '${at}')`)
}
function check(user: number, cuenta: number, ritual: number | null, momento: string, estado: 'hecho' | 'omitido', at: string): void {
  sql(`INSERT INTO servicio_checks (business_id, cuenta_id, cuenta_etiqueta, ritual_id, ritual_texto, momento, estado, user_id, created_at, updated_at)
       VALUES (${t.businessId}, ${cuenta}, 'ZZ Mesa ${cuenta}', ${ritual ?? 'NULL'}, 'ZZ ritual', '${momento}', '${estado}', ${user}, '${at}', '${at}')`)
}
function sugerencia(user: number, cuenta: number, tipo: string, producto: number, resultado: string, at: string): void {
  sql(`INSERT INTO servicio_sugerencias (business_id, user_id, cuenta_id, cuenta_etiqueta, tipo, producto_id, producto_nombre, franja, resultado, precio_usd, created_at, updated_at)
       VALUES (${t.businessId}, ${user}, ${cuenta}, 'ZZ Mesa ${cuenta}', '${tipo}', ${producto}, 'ZZ prod', 'noche', '${resultado}', ${PRECIO[producto]}, '${at}', '${at}')`)
}
const rituales = (user: number, cuenta: number, lista: Array<[number, 'hecho' | 'omitido']>, at: string): void => {
  const momento: Record<number, string> = { [r1]: 'abrir', [r2]: 'plato_fuerte', [r3]: 'cobrada' }
  for (const [r, e] of lista) check(user, cuenta, r, momento[r], e, at)
}

function settings(equipo: Record<string, unknown> = {}): void {
  assertCajaTenant(t.businessId)
  const s = {
    pos_modo_cuentas: true, pos_modo_mesero: true,
    servicio_tips: { activo: true, chequeo_min: 5, quieta_min: 25, max_por_cuenta: 10, usuarios_off: [], tipos_categoria: tiposCategoria, combina_activo: true, soporte_min: 3, confianza_min: 25, equipo_min_opiniones: 3, ...equipo },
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

function limpiar(): void {
  assertCajaTenant(t.businessId)
  const bid = t.businessId
  sql(`DELETE FROM customer_feedback WHERE business_id=${bid}`)
  const rets = sql(`SELECT id FROM returns WHERE business_id=${bid}`).split('\n').filter(Boolean)
  if (rets.length > 0) sql(`DELETE FROM return_items WHERE return_id IN (${rets.join(',')})`)
  sql(`DELETE FROM returns WHERE business_id=${bid}`)
  sql(`DELETE FROM servicio_sugerencias WHERE business_id=${bid}`)
  sql(`DELETE FROM servicio_checks WHERE business_id=${bid}`)
  sql(`DELETE FROM servicio_rituales WHERE business_id=${bid}`)
  purgeCajaTenant(bid)
}

test.beforeAll(async () => {
  t = ensureCajaTenant()
  limpiar()
  settings()
  for (const u of USUARIOS) {
    sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
         SELECT ${t.businessId}, '${u.nombre}', '${u.email}', '!no-login', '${u.rol}', NOW(3)
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${u.email}')`)
  }
  const idDe = (email: string): number => Number(one(`SELECT id FROM users WHERE email='${email}' AND business_id=${t.businessId}`))
  ;[leo, ana, ivi] = USUARIOS.map(u => idDe(u.email))
  menu = await seedMenu(await apiCaja(t), t.businessId)
  Object.assign(PRECIO, { [menu.smash]: 8, [menu.beef]: 9, [menu.coca]: 2, [menu.papas]: 3.5 })
  tiposCategoria = { [one(`SELECT category_id FROM products WHERE id=${menu.papas}`)]: 'postre' }
  settings()

  for (const [texto, momento, orden] of [['ZZ Saluda', 'abrir', 0], ['ZZ Ofrece postre', 'plato_fuerte', 1], ['ZZ Despídete', 'cobrada', 2]] as const) {
    sql(`INSERT INTO servicio_rituales (business_id, texto, momento, activo, orden, created_at, updated_at) VALUES (${t.businessId}, '${texto}', '${momento}', 1, ${orden}, '${ANTES}', '${ANTES}')`)
  }
  const rid = (texto: string): number => Number(one(`SELECT id FROM servicio_rituales WHERE business_id=${t.businessId} AND texto='${texto}'`))
  r1 = rid('ZZ Saluda'); r2 = rid('ZZ Ofrece postre'); r3 = rid('ZZ Despídete')
  // Un ritual PAUSADO no se exige para la mesa perfecta.
  sql(`INSERT INTO servicio_rituales (business_id, texto, momento, activo, orden, created_at, updated_at) VALUES (${t.businessId}, 'ZZ Pausado', 'marchar', 0, 3, '${ANTES}', '${ANTES}')`)

  const W = EN_SEMANA
  const { smash, beef, coca, papas } = menu
  // Leo
  const a1 = venta(W, leo, 990101, [smash, papas, beef]) // 8 + 3.5 + 9 = 20.5 → ajustamos con beef abajo
  sql(`UPDATE sales SET total_usd=20.5, total_bs=820 WHERE id=${a1}`)
  rituales(leo, 990101, [[r1, 'hecho'], [r2, 'hecho'], [r3, 'hecho']], W); opinion(a1, 5, leo, W)
  sugerencia(leo, 990101, 'postre', papas, 'agregada', W)
  const a2 = venta(W, leo, 990102, [smash, coca]) // 10
  rituales(leo, 990102, [[r1, 'hecho'], [r2, 'omitido']], W); opinion(a2, 4, leo, W)
  sugerencia(leo, 990102, 'combina', coca, 'mostrada', W)
  sql(`INSERT INTO returns (business_id, sale_id, reason, status, total_usd, total_bs, rate_used, restores_stock, created_by, created_at, updated_at)
       VALUES (${t.businessId}, ${a2}, 'ZZ devolución', 'approved', 4, 160, 40, 0, ${t.adminId}, '${W}', '${W}')`)
  sql(`UPDATE sales SET status='partial_return' WHERE id=${a2}`)
  const a3 = venta(W, leo, 990103, [smash, coca, coca]) // 12
  rituales(leo, 990103, [[r1, 'hecho'], [r2, 'hecho']], W); opinion(a3, 5, leo, W)
  sugerencia(leo, 990103, 'bebida', coca, 'agregada', W)
  check(leo, 990103, null, 'quieta', 'hecho', W) // aviso del sistema: no es un ritual del dueño
  // El cliente de A3 respondió en /opina que NO le ofrecieron postre (aunque Leo lo marcó «Hecho»).
  sql(`UPDATE servicio_checks SET cliente_confirma=0 WHERE business_id=${t.businessId} AND cuenta_id=990103 AND ritual_id=${r2}`)
  venta(W, leo, 990104, [beef, beef, beef, beef, smash, smash], 'cancelled') // anulada: no cuenta
  // Ana
  const b1 = venta(W, ana, 990201, [smash, smash, coca, beef]) // 27 → total fijo 15
  sql(`UPDATE sales SET total_usd=15, total_bs=600 WHERE id=${b1}`)
  rituales(ana, 990201, [[r1, 'hecho'], [r2, 'hecho'], [r3, 'hecho']], W); opinion(b1, 5, ana, W)
  sql(`UPDATE servicio_checks SET cliente_confirma=1 WHERE business_id=${t.businessId} AND cuenta_id=990201 AND ritual_id=${r2}`)
  const b2 = venta(W, ana, 990202, [beef]); rituales(ana, 990202, [[r1, 'hecho']], W); opinion(b2, 5, ana, W)
  const b3 = venta(W, ana, 990203, [beef]); opinion(b3, 5, ana, W)
  // Ivi (cajera)
  venta(W, ivi, 990301, [beef, beef, smash, smash, coca, coca, coca, coca, coca, coca]) // 9+9+8+8+12 = 46 → total fijo 30
  sql(`UPDATE sales SET total_usd=30, total_bs=1200 WHERE business_id=${t.businessId} AND atencion_draft_id=990301`)
  rituales(ivi, 990301, [[r1, 'hecho']], W)
  const c2 = venta(W, ivi, 990302, [coca, coca, coca]) // 6 → total 5
  sql(`UPDATE sales SET total_usd=5, total_bs=200 WHERE id=${c2}`)
  opinion(c2, 2, ivi, W)

  // Hoy
  const ahora = new Date(Date.now() - 2 * 60_000).toISOString().slice(0, 19).replace('T', ' ')
  const h1 = venta(ahora, leo, 990111, [smash])
  rituales(leo, 990111, [[r1, 'hecho']], ahora); opinion(h1, 3, leo, ahora)
  rituales(ana, 990211, [[r1, 'hecho'], [r2, 'hecho']], ahora)
})

const persona = (d: DesempenoEquipoDTO, id: number): MetricasPersona => {
  const p = d.personas.find(x => x.user_id === id)
  if (!p) throw new Error(`Falta la persona ${id}`)
  return p
}

test('E01 · el dueño ve a todo el equipo y los números cuadran con la semana sembrada', async () => {
  const dueno = await apiCaja(t)
  const r = await dueno.get(`/api/reports/servicio-equipo?semana=${sumar(SEMANA, 4)}`)
  expect(r.status()).toBe(200)
  const d = await r.json() as DesempenoEquipoDTO
  expect(d.semana).toBe(SEMANA)
  expect(d.personas.map(p => p.user_id).sort()).toEqual([leo, ana, ivi].sort())

  const L = persona(d, leo)
  expect(L.rituales).toEqual({ hechos: 6, ahora_no: 1 })
  expect(L.sugerencias.mostradas).toBe(3)
  expect(L.sugerencias.agregadas).toBe(2)
  expect(L.sugerencias.cobradas).toBe(2)
  expect(L.verificado).toEqual({ confirmados: 0, negados: 1 })
  // Papas 3.50 (prorrateado 20.5/20.5) + Coca 2 → 5.50; Bs al 40.
  expect(L.sugerencias.generado).toEqual({ usd: 5.5, bs: 220 })
  expect(L.opinion).toEqual({ promedio: 4.67, cantidad: 3 })
  expect(L.mesas).toBe(3)
  expect(L.vendido).toEqual({ usd: 38.5, bs: 1540 }) // 20.5 + 10 + 12 − 4 devuelto; la anulada no cuenta
  expect(L.ticket).toEqual({ usd: 12.83, bs: 513.33 })
  expect(L.postres).toBe(1) // vendidos: solo A1 lleva papas (postre)
  expect(L.bebidas).toBe(2)
  expect(L.mesas_perfectas).toBe(1) // A1 (sugerencia cobrada); A3 no: el cliente dijo que no

  const A = persona(d, ana)
  expect(A.rituales).toEqual({ hechos: 4, ahora_no: 0 })
  expect(A.opinion).toEqual({ promedio: 5, cantidad: 3 })
  expect(A.mesas).toBe(3)
  expect(A.ticket).toEqual({ usd: 11, bs: 440 })
  expect(A.postres).toBe(0)
  expect(A.verificado).toEqual({ confirmados: 1, negados: 0 })
  expect(A.mesas_perfectas).toBe(1) // B1 (el cliente confirmó); B2 tiene todo marcado y opinión 5, pero nada verificable

  const I = persona(d, ivi)
  expect(I.rituales).toEqual({ hechos: 1, ahora_no: 0 })
  expect(I.opinion).toEqual({ promedio: 2, cantidad: 1 })
  expect(I.mesas).toBe(2)
  expect(I.mesas_perfectas).toBe(0)

  // Cruce con la DB: rituales hechos de Leo en la semana (sin avisos del sistema) y su opinión promedio.
  const desde = utc(SEMANA, '00:00'), hasta = utc(sumar(SEMANA, 7), '00:00')
  expect(Number(one(`SELECT COUNT(*) FROM servicio_checks WHERE business_id=${t.businessId} AND user_id=${leo} AND estado='hecho' AND momento NOT IN ('quieta','combina') AND created_at>='${desde}' AND created_at<'${hasta}'`))).toBe(L.rituales.hechos)
  expect(Number(one(`SELECT ROUND(AVG(rating),2) FROM customer_feedback WHERE business_id=${t.businessId} AND atendio_id=${leo} AND created_at>='${desde}' AND created_at<'${hasta}'`))).toBe(L.opinion.promedio)
  expect(Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND atendio_id=${leo} AND status IN ('paid','partial_return') AND sold_at>='${desde}' AND sold_at<'${hasta}'`))).toBe(L.mesas)
})

test('E02 · reconocimientos de la semana: Mejor servicio, Más postres y Mesa perfecta', async () => {
  const d = await (await (await apiCaja(t)).get(`/api/reports/servicio-equipo?semana=${SEMANA}`)).json() as DesempenoEquipoDTO
  const de = (tipo: string): number[] => d.reconocimientos.filter(r => r.tipo === tipo).map(r => r.user_id).sort()
  expect(de('mejor_servicio')).toEqual([ana]) // Leo 4.67, Ivi solo 1 opinión (< 3)
  expect(de('postres')).toEqual([leo])
  expect(de('mesa_perfecta')).toEqual([leo, ana].sort())
  expect(d.reconocimientos.find(r => r.tipo === 'mejor_servicio')?.detalle).toBe('5 de 5 en 3 opiniones')

  // Con mínimo 1 opinión, Ivi sigue sin ganar (2 de 5) y Ana sigue siendo la mejor.
  settings({ equipo_min_opiniones: 1 })
  const d2 = await (await (await apiCaja(t)).get(`/api/reports/servicio-equipo?semana=${SEMANA}`)).json() as DesempenoEquipoDTO
  expect(d2.reconocimientos.filter(r => r.tipo === 'mejor_servicio').map(r => r.user_id)).toEqual([ana])
  settings()
})

test('E03 · "Mi turno" del mesero cuadra con la DB (hoy) y solo trae sus números', async () => {
  const m = await api(leo, 'mesero', 'ZZ Mesero Leo')
  const r = await m.get('/api/servicio/mi-turno?periodo=hoy&user_id=' + ana) // el parámetro ajeno se ignora
  expect(r.status()).toBe(200)
  const d = await r.json() as MiTurnoDTO
  expect(d.yo.user_id).toBe(leo)
  expect(d.yo.rituales).toEqual({ hechos: 1, ahora_no: 0 })
  expect(d.yo.opinion).toEqual({ promedio: 3, cantidad: 1 })
  expect(d.yo.mesas).toBe(1)
  expect(d.yo.ticket).toEqual({ usd: 8, bs: 320 })
  expect(d.yo.sugerencias).toEqual({ mostradas: 0, agregadas: 0, cobradas: 0, generado: { usd: 0, bs: 0 } })
  const hoy = utc(hoyKey(), '00:00')
  expect(Number(one(`SELECT COUNT(*) FROM servicio_checks WHERE business_id=${t.businessId} AND user_id=${leo} AND estado='hecho' AND momento NOT IN ('quieta','combina') AND created_at>='${hoy}'`))).toBe(d.yo.rituales.hechos)

  // Nada de otra persona en la respuesta: ni su id fuera de los reconocimientos, ni el detalle de sus reconocimientos.
  // `asistente` (nombre y trato del negocio, rama servicio-asistente-nombre) no es de ninguna persona.
  expect(Object.keys(d).sort()).toEqual(['asistente', 'desde', 'hasta', 'periodo', 'reconocimientos', 'yo'])
  expect(d.reconocimientos.semana).toBe(SEMANA)
  expect(d.reconocimientos.visibles).toBe(true)
  for (const x of d.reconocimientos.lista) {
    if (x.user_id === leo) expect(x.detalle).not.toBeNull()
    else expect(x.detalle).toBeNull()
  }
  expect(d.reconocimientos.lista.some(x => x.user_id === ana && x.tipo === 'mejor_servicio')).toBe(true)

  // Ana (mesera) ve SUS rituales de hoy (2), no los de Leo.
  const dAna = await (await (await api(ana, 'mesero', 'ZZ Mesera Ana')).get('/api/servicio/mi-turno?periodo=hoy')).json() as MiTurnoDTO
  expect(dAna.yo.user_id).toBe(ana)
  expect(dAna.yo.rituales.hechos).toBe(2)
  expect(dAna.yo.mesas).toBe(0)
})

test('E04 · el mesero y el cajero no entran al panel del dueño; el CSV exporta a todo el equipo', async () => {
  const m = await api(leo, 'mesero', 'ZZ Mesero Leo')
  expect((await m.get(`/api/reports/servicio-equipo?semana=${SEMANA}`)).status()).toBe(403)
  const c = await api(ivi, 'cashier', 'ZZ Cajera Ivi')
  // Al cajero el middleware lo manda a /pos (ADMIN_ONLY): nunca llega a la ruta ni recibe datos.
  const rc = await c.get(`/api/reports/servicio-equipo?semana=${SEMANA}`, { maxRedirects: 0 })
  expect([307, 403]).toContain(rc.status())
  expect(await rc.text()).not.toContain('ZZ Mesero Leo')
  // El cajero sí ve su propio turno.
  const ci = await (await c.get('/api/servicio/mi-turno?periodo=semana')).json() as MiTurnoDTO
  expect(ci.yo.user_id).toBe(ivi)

  const csv = await (await apiCaja(t)).get(`/api/reports/servicio-equipo?semana=${SEMANA}&formato=csv`)
  expect(csv.status()).toBe(200)
  expect(csv.headers()['content-type']).toContain('text/csv')
  const lineas = (await csv.text()).replace(/^\uFEFF/, '').trim().split(/\r\n/)
  expect(lineas).toHaveLength(4)
  const cab = lineas[0].split(';')
  const leoFila = lineas.find(l => l.includes('ZZ Mesero Leo')) ?? ''
  const col = (c: string): string => leoFila.split(';')[cab.indexOf(c)] ?? ''
  expect(['Sugerencias cobradas', 'Generado por sugerencias USD', 'Mesas con postre vendido', 'Mesas perfectas'].map(col)).toEqual(['2', '5.50', '1', '1'])
  // Lo marcado va al final, rotulado informativo.
  expect(['Rituales marcados Hecho (informativo)', 'Rituales marcados Ahora no (informativo)', 'Sugerencias mostradas (informativo)'].map(col)).toEqual(['6', '1', '3'])
  expect(cab.indexOf('Reconocimientos')).toBeLessThan(cab.indexOf('Rituales marcados Hecho (informativo)'))
  expect(leoFila).toContain('Más postres vendidos / Mesa perfecta')
})

test('E05 · nada usa datos de Google ni que el cliente nombre al mesero', () => {
  const archivos = [
    'src/lib/servicio/equipo.ts', 'src/lib/servicio/generado.ts', 'src/lib/servicio/semana.ts',
    'src/app/api/servicio/mi-turno/route.ts', 'src/app/api/reports/servicio-equipo/route.ts',
    'src/app/(dashboard)/mi-turno/MiTurno.tsx', 'src/app/(dashboard)/reportes/equipo/DesempenoPanel.tsx',
  ]
  for (const a of archivos) {
    const codigo = fs.readFileSync(path.join(__dirname, '..', a), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1') // sin comentarios
    // Ningún dato de Google: ni el enlace de reseñas (settings.opinion.google_url), ni sus ajustes, ni una API o URL de Google.
    expect(codigo, a).not.toMatch(/google_url|readOpinionSettings|googleapis|maps\.google|g\.page|place_?id/i)
    // Ni el comentario ni los chips del cliente (donde podría nombrar a alguien): solo rating y atendio_id (copiado de la venta).
    expect(codigo, a).not.toMatch(/comentario|chips/)
  }
})

test('E06 · reconocimientos apagados para el equipo: "Mi turno" no muestra nombres de otros', async () => {
  settings({ equipo_reconocimientos: false })
  const d = await (await (await api(leo, 'mesero', 'ZZ Mesero Leo')).get('/api/servicio/mi-turno')).json() as MiTurnoDTO
  expect(d.reconocimientos).toEqual({ semana: SEMANA, visibles: false, lista: [] })
  settings()
})

test('E07 · resumen semanal en Notificaciones: una sola vez, solo si está encendido', async () => {
  const dueno = await apiCaja(t)
  const contar = (): number => Number(one(`SELECT COUNT(*) FROM notifications WHERE business_id=${t.businessId} AND type='servicio_semana'`))
  sql(`DELETE FROM notifications WHERE business_id=${t.businessId} AND type='servicio_semana'`)
  settings({ equipo_resumen: false })
  expect((await dueno.get('/api/notifications/history')).status()).toBe(200)
  expect(contar()).toBe(0)

  settings({ equipo_resumen: true })
  const r = await dueno.get('/api/notifications/history')
  const items = (await r.json() as { notifications: Array<{ type: string; title: string; body: string; url: string }> }).notifications
  expect(contar()).toBe(1)
  const n = items.find(x => x.type === 'equipo')
  expect(n?.url).toBe(`/reportes/equipo?semana=${SEMANA}`)
  expect(n?.body).toContain('Mejor servicio: ZZ Mesera Ana')
  expect(n?.body).toMatch(/\$5\.50 \/ Bs\. 220\.00/) // dinero siempre en $ y Bs
  expect(one(`SELECT entity_id FROM notifications WHERE business_id=${t.businessId} AND type='servicio_semana'`)).toBe(SEMANA.replace(/-/g, ''))
  await dueno.get('/api/notifications/history')
  await dueno.get(`/api/reports/servicio-equipo?semana=${SEMANA}`)
  expect(contar()).toBe(1)
})

test('E08 · Configuración › Servicio guarda el estímulo al equipo', async () => {
  const dueno = await apiCaja(t)
  const cfg = await (await dueno.get('/api/servicio/config')).json() as { ajustes: Record<string, unknown>; rituales: Array<{ id: number; texto: string; momento: string; activo: boolean }> }
  expect(cfg.ajustes.equipo_reconocimientos).toBe(true)
  const put = await dueno.put('/api/servicio/config', {
    data: { ajustes: { ...cfg.ajustes, equipo_min_opiniones: 5, equipo_resumen: false }, rituales: cfg.rituales.map(r => ({ id: r.id, texto: r.texto, momento: r.momento, activo: r.activo })) },
  })
  expect(put.status()).toBe(200)
  const s = JSON.parse(one(`SELECT settings FROM businesses WHERE id=${t.businessId}`)) as { servicio_tips: Record<string, unknown> }
  expect(s.servicio_tips.equipo_min_opiniones).toBe(5)
  expect(s.servicio_tips.equipo_resumen).toBe(false)
  expect(s.servicio_tips.equipo_reconocimientos).toBe(true)
  // Un cliente viejo que no manda los campos nuevos no los borra.
  const { equipo_min_opiniones: _a, equipo_resumen: _b, equipo_reconocimientos: _c, ...viejo } = cfg.ajustes
  void _a; void _b; void _c
  await dueno.put('/api/servicio/config', { data: { ajustes: viejo, rituales: cfg.rituales.map(r => ({ id: r.id, texto: r.texto, momento: r.momento, activo: r.activo })) } })
  const s2 = JSON.parse(one(`SELECT settings FROM businesses WHERE id=${t.businessId}`)) as { servicio_tips: Record<string, unknown> }
  expect(s2.servicio_tips.equipo_min_opiniones).toBe(5)
  settings()
})

test('E09 · pantallas: "Mi turno" desde la tableta y el panel del dueño (capturas)', async ({ browser }) => {
  fs.mkdirSync(CAPTURAS, { recursive: true })
  for (const vp of [{ width: 1194, height: 834 }, { width: 390, height: 844 }]) {
    const ctx = await browser.newContext({ baseURL: BASE, viewport: vp, hasTouch: true })
    await ctx.addCookies([{ name: 'activopos_session', value: await token(leo, 'mesero', 'ZZ Mesero Leo'), url: BASE }])
    const page = await ctx.newPage()
    await page.goto('/mesero')
    await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('mesero-mi-turno').click()
    await expect(page).toHaveURL(/\/mi-turno/)
    await expect(page.getByTestId('mt-rituales').locator('[data-valor]')).toHaveText('1')
    await expect(page.getByTestId('mt-opinion').locator('[data-valor]')).toHaveText('3 de 5')
    await expect(page.getByTestId('mt-reconocimientos')).toContainText('ZZ Mesera Ana')
    await expect(page.getByTestId('mt-reconocimientos')).toContainText('Te ganaste')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: path.join(CAPTURAS, `equipo-mi-turno-${vp.width}.png`), fullPage: true })
    // En el shell del mesero (sin scroll propio) la página desliza: los reconocimientos se alcanzan.
    await page.getByTestId('mt-reconocimientos').scrollIntoViewIfNeeded()
    await expect(page.getByTestId('mt-reconocimientos')).toBeInViewport()
    await page.screenshot({ path: path.join(CAPTURAS, `equipo-mi-turno-${vp.width}-reconocimientos.png`) })
    // El mesero no entra al panel del dueño.
    await page.goto('/reportes/equipo')
    await expect(page).not.toHaveURL(/\/reportes\/equipo/)
    await ctx.close()
  }
  for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const ctx = await browser.newContext({ baseURL: BASE, viewport: vp })
    await ctx.addCookies([{ name: 'activopos_session', value: await token(t.adminId, 'admin', 'ZZ Caja Admin'), url: BASE }])
    const page = await ctx.newPage()
    await page.goto(`/reportes/equipo?semana=${SEMANA}`)
    await expect(page.getByTestId('desempeno-personas').locator('li')).toHaveCount(3, { timeout: 30_000 })
    await expect(page.locator(`[data-user="${leo}"] [data-k="perfectas"]`).first()).toHaveText('1')
    await expect(page.getByTestId('desempeno-exportar')).toHaveAttribute('href', `/api/reports/servicio-equipo?semana=${SEMANA}&formato=csv`)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: path.join(CAPTURAS, `equipo-panel-${vp.width}.png`), fullPage: true })
    await ctx.close()
  }
})

test.afterAll(() => {
  if (t) limpiar()
})
