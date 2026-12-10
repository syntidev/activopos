import { execFileSync } from 'child_process'
import path from 'path'
import { rmSync } from 'fs'
import { test, expect, request as pwRequest, type APIRequestContext, type APIResponse } from '@playwright/test'
import { SignJWT } from 'jose'
import sharp from 'sharp'
import { envValue, sql } from './alta-helpers'
import { ownBusiness } from './helpers/own-business'
import { businessDateKey, shiftDateKey } from '../src/lib/business-day'

/**
 * API de patrocinios (L2-A). SOLO en una base temporal: TEST_DB = la base del dev server (:3001), arrancado con
 *   CUSTOM_DOMAINS="200k.zza.test=zza-pruebas:evento"
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const DB = process.env.TEST_DB ?? ''
const { businessId: BID, adminId: ADMIN, cashierId: CAJERO, slug: SLUG } = ownBusiness()
const HOY = businessDateKey()

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

let admin: APIRequestContext
let cajero: APIRequestContext
let anonimo: APIRequestContext
let otro: APIRequestContext
let otroId = 0
let eventoId = 0
let api = ''
const activos: Record<'portada' | 'kit' | 'km', number> = { portada: 0, kit: 0, km: 0 }
let nivelId = 0
let oficialId = 0

const ctx = async (userId: number, businessId: number, role: string) => {
  const token = await new SignJWT({ userId, businessId, role, name: 'ZZA Evento' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${token}` } })
}

const sembrar = (...extra: string[]): string =>
  execFileSync(process.execPath, [path.join('node_modules', 'ts-node', 'dist', 'bin.js'), '--project', 'tests/tsconfig.json', 'scripts/_sembrar_evento_200k.ts', `--slug=${SLUG}`, '--fecha=2027-09-08', ...extra],
    { env: { ...process.env, DB_NAME: DB }, encoding: 'utf8' })

async function json<T = Record<string, unknown>>(res: APIResponse, status = 200): Promise<T> {
  const text = await res.text()
  expect(res.status(), text).toBe(status)
  return JSON.parse(text) as T
}

interface Pat { patrocinio: { id: number; estado: string; al_dia: boolean; cuotas: { periodo: string; situacion: string; abonado_usd: number; saldo_usd: number; pagos: { id: number; anulado: boolean }[] }[]; activos: { activo_id: number; estado_entrega: string }[]; vigente_hasta: string | null; logo_path: string | null } }
interface Pub { patrocinantes: Record<string, unknown>[] }

const publicos = async (ubicacion: string): Promise<string[]> =>
  (await json<Pub>(await anonimo.get(`/api/public/evento/${SLUG}/patrocinantes?ubicacion=${ubicacion}`))).patrocinantes.map(p => p.empresa as string)

const alta = (empresa: string, extra: Record<string, unknown>) =>
  admin.post(`${api}/patrocinios`, { data: { empresa, contacto_nombre: 'ZZ Contacto', telefono: '0414-555.12.34', email: 'zz@zza.test', rif: 'J-1234', modalidad: 'temporada', ...extra } })

const pagar = (id: number, data: Record<string, unknown> = {}) =>
  admin.post(`${api}/patrocinios/${id}/pago`, { data: { monto: 100, metodo: 'Zelle', fecha: HOY, ...data } })

test.beforeAll(async () => {
  if (!DB || DB === 'activopos') throw new Error('Este spec escribe: define TEST_DB con una base TEMPORAL')
  // Repetible: borra lo que dejó una corrida anterior (el evento arrastra en cascada todo lo suyo).
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET evento_enabled=0 WHERE id=${BID}`)
  sql(`DELETE FROM products WHERE business_id=${BID} AND name='ZZA Evento Kit'`)
  sql("DELETE FROM businesses WHERE catalog_slug='zz-otro-evento'")
  const config = JSON.stringify({ nombre_evento: 'ZZA Gran Fondo', fecha_texto: '8 de septiembre', badge_hero: '', seo_title: '', seo_description: '', activo: true, mostrar_en_header: true })
  sql(`UPDATE businesses SET catalog_active=1, active=1, kit200k_config='${config}' WHERE id=${BID}`)
  sql(`INSERT INTO products (business_id,name,images,price_per_unit_usd,sale_mode,product_type,active,updated_at) VALUES (${BID},'ZZA Evento Kit','[]',50,'unit','combo',1,NOW(3))`)
  sql(`INSERT INTO businesses (name,email,catalog_slug,evento_enabled,settings,updated_at) VALUES ('ZZ Otro','zz-otro@zza.test','zz-otro-evento',1,'{}',NOW(3))`)
  otroId = Number(sql("SELECT id FROM businesses WHERE catalog_slug='zz-otro-evento'"))
  admin = await ctx(ADMIN, BID, 'admin')
  cajero = await ctx(CAJERO, BID, 'cashier')
  otro = await ctx(ADMIN, otroId, 'admin')
  anonimo = await pwRequest.newContext({ baseURL: BASE })
})

test.afterAll(() => {
  // Deja el negocio de pruebas como lo esperan los otros specs del evento.
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET evento_enabled=0, kit200k_config=NULL WHERE id=${BID}`)
  sql(`DELETE FROM products WHERE business_id=${BID} AND name='ZZA Evento Kit'`)
  sql("DELETE FROM businesses WHERE catalog_slug='zz-otro-evento'")
  rmSync(path.join('storage', 'tenants', String(BID), 'evento'), { recursive: true, force: true })
})

test('antes de sembrar: el módulo está apagado y el sitio vive de la config del kit', async () => {
  expect((await admin.get('/api/evento')).status()).toBe(403)
  const portada = await anonimo.get(`/evento/${SLUG}`)
  expect(portada.status()).toBe(200)
  expect(await portada.text()).toContain('ZZA Gran Fondo')
  expect((await anonimo.get(`/api/public/evento/${SLUG}/patrocinantes?ubicacion=kit`)).status()).toBe(404)
})

test('siembra: simula por defecto, aplica una sola vez, tema clásico', async () => {
  expect(sembrar()).toContain('SIMULACIÓN')
  expect(Number(sql(`SELECT COUNT(*) FROM eventos WHERE business_id=${BID}`))).toBe(0)
  sembrar('--aplicar')
  expect(sembrar('--aplicar')).toContain('no se toca')
  // La siembra bloquea el proceso varios segundos y el socket keep-alive se cae: sesión nueva.
  admin = await ctx(ADMIN, BID, 'admin')
  cajero = await ctx(CAJERO, BID, 'cashier')
  otro = await ctx(ADMIN, otroId, 'admin')
  anonimo = await pwRequest.newContext({ baseURL: BASE })
  const { eventos } = await json<{ eventos: { id: number; tema: string; fecha_evento: string; nombre: string }[] }>(await admin.get('/api/evento'))
  expect(eventos).toHaveLength(1)
  expect(eventos[0]).toMatchObject({ tema: 'clasico', fecha_evento: '2027-09-08', nombre: 'ZZA Gran Fondo' })
  eventoId = eventos[0].id
  api = `/api/evento/${eventoId}`
})

test('quién no entra: sin sesión, cajero y otro negocio', async () => {
  expect((await anonimo.get(api, { maxRedirects: 0 })).status()).toBe(307)
  expect((await cajero.get(api)).status()).toBe(403)
  expect((await cajero.post(`${api}/activos`, { data: {} })).status()).toBe(403)
  expect((await otro.get(api)).status()).toBe(404)
  expect((await otro.patch(api, { data: { nombre: 'Tomado' } })).status()).toBe(404)
  expect((await otro.get(`${api}/patrocinios`)).status()).toBe(404)
})

test('editar el evento', async () => {
  const { evento } = await json<{ evento: Record<string, unknown> }>(await admin.patch(api, {
    data: { nombre: 'ZZA 200K', fecha_evento: '2027-09-08', cifras: { ciclistas: 1000 }, datos_pago: [{ metodo: 'Zelle', detalle: 'zz@zza.test' }], whatsapp_contacto: '+58 414-0000000' },
  }))
  expect(evento).toMatchObject({ nombre: 'ZZA 200K', whatsapp_contacto: '+584140000000' })
  expect((await admin.patch(api, { data: { tema: 'neon' } })).status()).toBe(400)
  expect((await admin.patch(api, { data: { business_id: otroId } })).status()).toBe(400)
  expect(await (await anonimo.get(`/evento/${SLUG}`)).text()).toContain('ZZA 200K')
})

test('activos y paquete', async () => {
  expect((await admin.post(`${api}/activos`, { data: { tipo: 'web', nombre: 'Sin sitio', precio_usd: 1, cupos: 1 } })).status()).toBe(422)
  expect((await admin.post(`${api}/activos`, { data: { tipo: 'fisico', nombre: 'Manga', ubicacion: 'kit', precio_usd: 1, cupos: 1 } })).status()).toBe(422)
  const crear = async (data: Record<string, unknown>) =>
    (await json<{ activo: { id: number } }>(await admin.post(`${api}/activos`, { data: { precio_usd: 100, cupos: 5, ...data } }), 201)).activo.id
  activos.portada = await crear({ tipo: 'web', nombre: 'Franja oficial', ubicacion: 'portada_oficial' })
  activos.kit = await crear({ tipo: 'web', nombre: 'Cuadro en el kit', ubicacion: 'kit' })
  activos.km = await crear({ tipo: 'fisico', nombre: 'Hidratación km 60', cupos: 1 })
  nivelId = (await json<{ id: number }>(await admin.post(`${api}/niveles`, {
    data: { nombre: 'Oficial', precio_temporada_usd: 500, precio_mensual_usd: 60, cupos_max: 2, tamano: 'grande', activo_ids: [activos.portada, activos.kit] },
  }), 201)).id
  expect((await admin.post(`${api}/niveles`, { data: { nombre: 'X', precio_temporada_usd: 1, cupos_max: 1, tamano: 'pequeno', activo_ids: [999999] } })).status()).toBe(422)
})

test('sin pago no aparece; al pagar aparece solo con campos públicos', async () => {
  const { patrocinio } = await json<Pat>(await alta('ZZ Oficial', { nivel_id: nivelId, url_destino: 'https://example.com/zz', frase: 'Pedaleamos contigo' }), 201)
  oficialId = patrocinio.id
  expect(patrocinio.estado).toBe('pendiente_pago')
  expect(await publicos('kit')).toEqual([])
  expect((await anonimo.get(`/evento/${SLUG}/r/${oficialId}`, { maxRedirects: 0 })).status()).toBe(404)
  expect((await admin.post(`${api}/patrocinios/${oficialId}/estado`, { data: { accion: 'retirar' } })).status()).toBe(422)

  // Abono parcial: se acepta y activa, pero no publica hasta cubrir la cuota.
  const abono = await json<Pat>(await pagar(oficialId, { monto: 200, referencia: 'ZZ-1' }))
  expect(abono.patrocinio).toMatchObject({ estado: 'activo', al_dia: false })
  expect(abono.patrocinio.cuotas[0]).toMatchObject({ situacion: 'abonada', abonado_usd: 200, saldo_usd: 300 })
  expect(await publicos('kit')).toEqual([])
  expect((await pagar(oficialId, { monto: 300.01 })).status()).toBe(422)
  const pagado = await json<Pat>(await pagar(oficialId, { monto: 300, referencia: 'ZZ-2' }))
  expect(pagado.patrocinio).toMatchObject({ estado: 'activo', al_dia: true, vigente_hasta: '2027-09-23' })
  expect((await pagar(oficialId)).status()).toBe(422)

  const res = await json<Pub>(await anonimo.get(`/api/public/evento/${SLUG}/patrocinantes?ubicacion=kit`))
  expect(res.patrocinantes).toEqual([{
    id: oficialId, empresa: 'ZZ Oficial', logo: null, url: `/evento/${SLUG}/r/${oficialId}?u=kit`,
    frase: 'Pedaleamos contigo', nivel: 'Oficial', tamano: 'grande',
  }])
  expect(await publicos('portada_oficial')).toEqual(['ZZ Oficial'])
  expect(await publicos('pie')).toEqual([])
  expect((await anonimo.get(`/api/public/evento/${SLUG}/patrocinantes?ubicacion=techo`)).status()).toBe(400)

  const clic = await anonimo.get(`/evento/${SLUG}/r/${oficialId}`, { maxRedirects: 0 })
  expect([clic.status(), clic.headers()['location']]).toEqual([302, 'https://example.com/zz'])
  const sub = await anonimo.get(`/api/public/evento/${SLUG}/patrocinantes?ubicacion=kit`, { headers: { 'x-forwarded-host': '200k.zza.test' } })
  expect((await json<Pub>(sub)).patrocinantes[0].url).toBe(`/r/${oficialId}?u=kit`)
})

test('anular un abono lo vuelve a ocultar y la fila no se borra', async () => {
  const detalle = await json<Pat>(await admin.get(`${api}/patrocinios/${oficialId}`))
  const url = `${api}/patrocinios/${oficialId}/pagos/${detalle.patrocinio.cuotas[0].pagos[1].id}/anular`
  const motivo = { data: { motivo: 'Transferencia rebotada' } }
  expect((await admin.post(url, { data: {} })).status()).toBe(400)
  expect((await cajero.post(url, motivo)).status()).toBe(403)
  expect((await otro.post(url, motivo)).status()).toBe(404)

  const anulado = await json<Pat>(await admin.post(url, motivo))
  expect(anulado.patrocinio.cuotas[0]).toMatchObject({ situacion: 'abonada', abonado_usd: 200, saldo_usd: 300 })
  expect(anulado.patrocinio.cuotas[0].pagos.map(p => p.anulado)).toEqual([false, true])
  expect(await publicos('kit')).toEqual([])
  expect((await admin.post(url, motivo)).status()).toBe(409)

  await json(await pagar(oficialId, { monto: 300, referencia: 'ZZ-3' }))
  expect(await publicos('kit')).toEqual(['ZZ Oficial'])
})

test('enlace peligroso rechazado', async () => {
  expect((await alta('ZZ Malo', { precio_usd: 1, url_destino: 'javascript:alert(1)' })).status()).toBe(400)
})

test('solo activo físico: pagado y aun así no enciende ningún cuadro; el cupo se respeta', async () => {
  const { patrocinio } = await json<Pat>(await alta('ZZ Fisico', { precio_usd: 80, activo_ids: [activos.km] }), 201)
  await json(await pagar(patrocinio.id, { monto: 80 }))
  for (const u of ['portada_oficial', 'kit', 'pie', 'pagina']) expect(await publicos(u), u).not.toContain('ZZ Fisico')
  expect((await alta('ZZ Sin cupo', { precio_usd: 80, activo_ids: [activos.km] })).status()).toBe(422)

  const url = `${api}/patrocinios/${patrocinio.id}/activos/${activos.km}`
  const entregado = await json<Pat>(await admin.patch(url, { data: { estado_entrega: 'entregado', nota: 'Instalado' } }))
  expect(entregado.patrocinio.activos[0].estado_entrega).toBe('entregado')
})

test('mensual: se ve con la cuota del mes pagada, no antes', async () => {
  const { patrocinio } = await json<Pat>(await alta('ZZ Mensual', { nivel_id: nivelId, modalidad: 'mensual' }), 201)
  const haceDosMeses = shiftDateKey(HOY, -62)
  const activado = await json<Pat>(await pagar(patrocinio.id, { monto: 60, vigente_desde: haceDosMeses }))
  expect(activado.patrocinio.cuotas[0]).toMatchObject({ periodo: haceDosMeses.slice(0, 7), situacion: 'cobrada' })
  expect(await publicos('kit')).not.toContain('ZZ Mensual')
  await json(await pagar(patrocinio.id, { monto: 60, periodo: HOY.slice(0, 7) }))
  expect(await publicos('kit')).toEqual(['ZZ Mensual', 'ZZ Oficial'])
  expect((await pagar(patrocinio.id, { monto: 60, periodo: HOY.slice(0, 7) })).status()).toBe(422)
  // Paquete de 2 cupos lleno.
  expect((await alta('ZZ Tercero', { nivel_id: nivelId })).status()).toBe(422)

  await json(await admin.post(`${api}/patrocinios/${patrocinio.id}/estado`, { data: { accion: 'retirar' } }))
  expect(await publicos('kit')).toEqual(['ZZ Oficial'])
})

test('vencido desaparece solo', async () => {
  const { patrocinio } = await json<Pat>(await alta('ZZ Vencido', { precio_usd: 10, activo_ids: [activos.kit] }), 201)
  const r = await json<Pat>(await pagar(patrocinio.id, { monto: 10, vigente_desde: shiftDateKey(HOY, -30), vigente_hasta: shiftDateKey(HOY, -1) }))
  expect(r.patrocinio.estado).toBe('vencido')
  expect(await publicos('kit')).not.toContain('ZZ Vencido')
})

test('solicitud: rechazar exige motivo; aprobar aparta cupo', async () => {
  sql(`INSERT INTO patrocinios (business_id,evento_id,empresa,contacto_nombre,telefono,precio_usd,updated_at) VALUES (${BID},${eventoId},'ZZ Solicitud','ZZ','04140000000',10,NOW(3))`)
  const id = Number(sql("SELECT id FROM patrocinios WHERE empresa='ZZ Solicitud'"))
  const url = `${api}/patrocinios/${id}/estado`
  expect((await pagar(id)).status()).toBe(422)
  expect((await admin.post(url, { data: { accion: 'rechazar' } })).status()).toBe(400)
  expect((await json<Pat>(await admin.post(url, { data: { accion: 'rechazar', motivo: 'Rubro no admitido' } }))).patrocinio.estado).toBe('rechazado')
  expect((await admin.post(url, { data: { accion: 'aprobar' } })).status()).toBe(422)
})

test('búsqueda, logo y token del reporte', async () => {
  const buscar = async (q: string) =>
    (await json<{ patrocinios: { empresa: string }[] }>(await admin.get(`${api}/patrocinios?q=${encodeURIComponent(q)}`))).patrocinios.map(p => p.empresa)
  expect(await buscar('oficial contacto')).toEqual(['ZZ Oficial'])
  expect(await buscar('0414-555 mensual')).toEqual(['ZZ Mensual'])

  const url = `${api}/patrocinios/${oficialId}/logo`
  const png = await sharp({ create: { width: 40, height: 20, channels: 4, background: '#ff0000' } }).png().toBuffer()
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')
  expect((await admin.post(url, { multipart: { file: { name: 'a.png', mimeType: 'image/png', buffer: svg } } })).status()).toBe(400)
  const subido = await json<{ logo_path: string }>(await admin.post(url, { multipart: { file: { name: 'a.png', mimeType: 'image/png', buffer: png } } }), 201)
  expect(subido.logo_path).toMatch(new RegExp(`^/storage/tenants/${BID}/evento/[0-9a-f-]+\\.webp$`))

  const generar = async () => (await json<{ token: string }>(await admin.post(`${api}/patrocinios/${oficialId}/token`), 201)).token
  const uno = await generar()
  const dos = await generar()
  expect(dos).not.toBe(uno)
  const guardado = sql(`SELECT reporte_token_hash FROM patrocinios WHERE id=${oficialId}`)
  expect(guardado).toMatch(/^[0-9a-f]{64}$/)
  expect(await (await admin.get(`${api}/patrocinios/${oficialId}`)).text()).not.toContain(guardado)
})

test('una edición futura desactivada no tumba el sitio', async () => {
  sql(`INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,activo,updated_at) VALUES (${BID},'zz-2028','ZZ Futuro',2028,'2028-09-08',0,NOW(3))`)
  const portada = await anonimo.get(`/evento/${SLUG}`)
  expect(portada.status()).toBe(200)
  expect(await portada.text()).toContain('ZZA 200K')
})

test('dos aprobaciones simultáneas sobre el último cupo: solo una pasa', async () => {
  for (let ronda = 1; ronda <= 5; ronda++) {
    const { id: nivel } = await json<{ id: number }>(await admin.post(`${api}/niveles`, {
      data: { nombre: `ZZ Unico ${ronda}`, precio_temporada_usd: 10, cupos_max: 1, tamano: 'pequeno', activo_ids: [] },
    }), 201)
    const ids = ['A', 'B'].map(letra => {
      const empresa = `ZZ Carrera ${ronda}${letra}`
      sql(`INSERT INTO patrocinios (business_id,evento_id,nivel_id,empresa,contacto_nombre,telefono,precio_usd,updated_at) VALUES (${BID},${eventoId},${nivel},'${empresa}','ZZ','04140000000',10,NOW(3))`)
      return Number(sql(`SELECT id FROM patrocinios WHERE empresa='${empresa}'`))
    })
    // El INSERT por consola bloquea el proceso: sesión nueva para no heredar un socket caído.
    admin = await ctx(ADMIN, BID, 'admin')
    const estados = await Promise.all(ids.map(async id => (await admin.post(`${api}/patrocinios/${id}/estado`, { data: { accion: 'aprobar' } })).status()))
    expect([...estados].sort(), `ronda ${ronda}`).toEqual([200, 422])
  }
})

test('borrados protegidos', async () => {
  expect((await admin.delete(`${api}/niveles/${nivelId}`)).status()).toBe(422)
  expect((await admin.delete(`${api}/activos/${activos.kit}`)).status()).toBe(422)
})
