import { rmSync } from 'fs'
import path from 'path'
import { test, request as pwRequest, type APIRequestContext, type APIResponse } from '@playwright/test'
import { expect } from './helpers/expect'
import { SignJWT } from 'jose'
import sharp from 'sharp'
import { envValue, sql } from './alta-helpers'
import { ensureOwnBusinessA } from './helpers/own-business'

/** Solicitud pública "Sé patrocinante" y puerta del sitio (L3-A). SOLO en base temporal: TEST_DB = la del server. */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const DB = process.env.TEST_DB ?? ''
const { businessId: BID, adminId: ADMIN, slug: SLUG } = ensureOwnBusinessA({ guardarEnv: false })
/** Cada corrida usa IPs propias: el límite vive en la memoria del servidor. */
const RED = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

let admin: APIRequestContext
let anonimo: APIRequestContext
let api = ''
let eventoId = 0
let grande = 0
let chico = 0
let ips = 0

const config = (activo: boolean): string =>
  JSON.stringify({ nombre_evento: 'ZZ Kit', fecha_texto: '', badge_hero: '', seo_title: '', seo_description: '', activo, mostrar_en_header: false })

async function json<T = Record<string, unknown>>(res: APIResponse, status = 200): Promise<T> {
  const text = await res.text()
  expect(res.status(), text).toBe(status)
  return JSON.parse(text) as T
}

type Archivo = { name: string; mimeType: string; buffer: Buffer }
const enviar = (extra: Record<string, string | Archivo> = {}, ip = `${RED}.${++ips}`) =>
  anonimo.post(`/api/public/evento/${SLUG}/patrocinio`, {
    headers:   { 'x-real-ip': ip },
    multipart: {
      empresa: 'ZZ Ferretería', contacto: 'ZZ Contacto', whatsapp: '0414-555.12.34', correo: 'zz@zza.test',
      nivel_id: String(grande), modalidad: 'temporada', ...extra,
    },
  })

/** Sesiones nuevas: tras muchos `sql()` síncronos el socket keep-alive puede estar caído. */
async function sesiones(): Promise<void> {
  const token = await new SignJWT({ userId: ADMIN, businessId: BID, role: 'admin', name: 'ZZ' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  admin = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${token}` } })
  anonimo = await pwRequest.newContext({ baseURL: BASE })
}

const total = (): number => Number(sql(`SELECT COUNT(*) FROM patrocinios WHERE business_id=${BID}`))

test.beforeAll(async () => {
  test.setTimeout(120_000)
  if (!DB || DB === 'activopos') throw new Error('Este spec escribe: define TEST_DB con una base TEMPORAL')
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`DELETE FROM products WHERE business_id=${BID} AND name='ZZ Solicitud Kit'`)
  sql(`UPDATE businesses SET catalog_active=1, active=1, reservas_enabled=1, evento_enabled=1, phone='0414-0000000', kit200k_config='${config(true)}' WHERE id=${BID}`)
  sql(`INSERT INTO products (business_id,name,images,price_per_unit_usd,sale_mode,product_type,active,updated_at) VALUES (${BID},'ZZ Solicitud Kit','[]',50,'unit','combo',1,NOW(3))`)
  sql(`INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,updated_at) VALUES (${BID},'${SLUG}','ZZ Fondo 200K',2027,'2027-09-08',NOW(3))`)
  eventoId = Number(sql(`SELECT id FROM eventos WHERE business_id=${BID}`))
  api = `/api/evento/${eventoId}`
  await sesiones()

  const activo = (await json<{ activo: { id: number } }>(await admin.post(`${api}/activos`, { data: { tipo: 'web', nombre: 'Muro', ubicacion: 'pagina', precio_usd: 1, cupos: 20 } }), 201)).activo.id
  const nivel = async (data: Record<string, unknown>) =>
    (await json<{ id: number }>(await admin.post(`${api}/niveles`, { data: { precio_temporada_usd: 300, activo_ids: [activo], ...data } }), 201)).id
  grande = await nivel({ nombre: 'Oficial', precio_mensual_usd: 40, cupos_max: 10, tamano: 'grande' })
  chico = await nivel({ nombre: 'Amigo', cupos_max: 1, tamano: 'pequeno' })
})

test.afterAll(() => {
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET evento_enabled=0, reservas_enabled=0, kit200k_config=NULL WHERE id=${BID}`)
  sql(`DELETE FROM products WHERE business_id=${BID} AND name='ZZ Solicitud Kit'`)
  rmSync(path.join('storage', 'tenants', String(BID), 'evento'), { recursive: true, force: true })
})

test('venta del kit pausada: solo /kit lo dice; el resto del sitio sigue en pie', async () => {
  const ver = async (ruta: string) => {
    const r = await anonimo.get(`/evento/${SLUG}${ruta}`)
    return { status: r.status(), texto: await r.text() }
  }
  expect((await ver('/kit')).texto).toContain('Reservar mi kit')

  for (const pausa of [`kit200k_config='${config(false)}'`, 'kit200k_config=NULL', 'reservas_enabled=0']) {
    sql(`UPDATE businesses SET reservas_enabled=1, kit200k_config='${config(true)}' WHERE id=${BID}`)
    sql(`UPDATE businesses SET ${pausa} WHERE id=${BID}`)
    await sesiones()
    const kit = await ver('/kit')
    expect(kit.status, pausa).toBe(200)
    // Kit apagado en su configuración → telón (commit 54a0afe). Módulo de reservas apagado → aviso de pausa.
    expect(kit.texto, pausa).toContain(pausa.startsWith('kit200k_config') ? 'data-telon' : 'Reservas pausadas')
    expect(kit.texto, pausa).not.toContain('Reservar mi kit')
    expect((await ver('')).status, pausa).toBe(200)
    expect((await ver('/patrocinantes')).status, pausa).toBe(200)
  }

  // Lo que sí apaga el sitio: el evento o el módulo.
  for (const [apagar, encender] of [
    [`UPDATE eventos SET activo=0 WHERE id=${eventoId}`, `UPDATE eventos SET activo=1 WHERE id=${eventoId}`],
    [`UPDATE businesses SET evento_enabled=0 WHERE id=${BID}`, `UPDATE businesses SET evento_enabled=1 WHERE id=${BID}`],
  ]) {
    sql(apagar)
    await sesiones()
    for (const ruta of ['', '/kit', '/patrocinantes']) expect((await ver(ruta)).status, `${apagar} ${ruta}`).toBe(404)
    expect((await enviar()).status()).toBe(404)
    sql(encender)
  }
  // La venta queda pausada: las solicitudes de patrocinio no dependen de ella.
  sql(`UPDATE businesses SET reservas_enabled=1, kit200k_config='${config(false)}' WHERE id=${BID}`)
  await sesiones()
})

test('formas de pago por método; el texto libre del panel sigue valiendo', async () => {
  const guardar = (datos_pago: unknown) => admin.patch(api, { data: { datos_pago } })
  const { evento } = await json<{ evento: { datos_pago: { metodo: string; detalle: string }[] } }>(await guardar([
    { metodo: 'zelle', correo: 'pagos@zza.test', titular: 'ZZ Bici' },
    { metodo: 'binance', cuenta: '123456' },
    { metodo: 'pago_movil', banco: '0102', cedula: 'V-1', telefono: '04140000000' },
    { metodo: 'efectivo', instrucciones: 'En la tienda' },
    { metodo: 'Transferencia', detalle: 'Cuenta 0102' },
  ]))
  expect(evento.datos_pago.map(f => f.detalle)).toEqual(['pagos@zza.test · ZZ Bici', '123456', '0102 · V-1 · 04140000000', 'En la tienda', 'Cuenta 0102'])
  // El panel reenvía lo que leyó, con `detalle` incluido.
  expect((await guardar(evento.datos_pago)).status()).toBe(200)
  expect((await guardar([{ metodo: 'pago_movil', banco: '0102' }])).status()).toBe(400)
})

test('solicitud con logo: queda por aprobar, con número, precio del servidor y datos de pago', async () => {
  const png = await sharp({ create: { width: 40, height: 20, channels: 4, background: '#ff0000' } }).png().toBuffer()
  const r = await json<{ numero: string; nivel: string; datos_pago: { metodo: string }[]; whatsapp_url: string }>(
    await enviar({ logo: { name: 'a.png', mimeType: 'image/png', buffer: png }, frase: 'Rodamos juntos', url_destino: '@zz.ferre', pide_diseno: 'true' }), 201)
  expect(r.numero).toMatch(/^P200K-\d{4,}$/)
  expect(r.nivel).toBe('Oficial')
  expect(r.datos_pago.map(f => f.metodo)).toContain('zelle')
  expect(decodeURIComponent(r.whatsapp_url)).toContain(`envié la solicitud ${r.numero} para Oficial del 200K`)

  const { patrocinios } = await json<{ patrocinios: Record<string, unknown>[] }>(await admin.get(`${api}/patrocinios?q=${r.numero}`))
  expect(patrocinios).toHaveLength(1)
  expect(patrocinios[0]).toMatchObject({ numero: r.numero, estado: 'solicitud', precio_usd: 300, url_destino: 'https://instagram.com/zz.ferre', pide_diseno: true, sin_logo: false, telefono: '04145551234' })
  expect(String(patrocinios[0].logo_path)).toMatch(new RegExp(`^/storage/tenants/${BID}/evento/[0-9a-f-]+\\.webp$`))
  expect(patrocinios[0].activos).toHaveLength(1)

  const { eventos } = await json<{ eventos: { solicitudes_nuevas: number }[] }>(await admin.get('/api/evento'))
  expect(eventos[0].solicitudes_nuevas).toBe(1)

  const aprobada = await json<{ patrocinio: { estado: string; activos: unknown[] } }>(await admin.post(`${api}/patrocinios/${String(patrocinios[0].id)}/estado`, { data: { accion: 'aprobar' } }))
  expect(aprobada.patrocinio).toMatchObject({ estado: 'pendiente_pago' })
  expect(aprobada.patrocinio.activos).toHaveLength(1)
})

test('rechaza lo que no vale, sin crear nada', async () => {
  const antes = total()
  await sesiones()
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')
  expect((await enviar({ logo: { name: 'a.png', mimeType: 'image/png', buffer: svg } })).status()).toBe(422)
  expect((await enviar({ logo: { name: 'a.png', mimeType: 'image/png', buffer: Buffer.alloc(2.5 * 1024 * 1024) } })).status()).toBe(422)
  expect((await enviar({ nivel_id: String(chico), frase: 'No me toca' })).status()).toBe(422)
  expect((await enviar({ nivel_id: String(chico), modalidad: 'mensual' })).status()).toBe(422)
  expect((await enviar({ precio_usd: '1' })).status()).toBe(400)
  expect((await enviar({ url_destino: 'javascript:alert(1)' })).status()).toBe(400)
  expect((await enviar({ correo: 'no-es-correo' })).status()).toBe(400)
  expect(total()).toBe(antes)
})

test('campo trampa: responde 200 y no crea', async () => {
  const antes = total()
  await sesiones()
  expect(await json(await enviar({ website: 'http://spam.test' }))).toEqual({ ok: true })
  expect(total()).toBe(antes)
})

test('paquete sin cupo → 409', async () => {
  await json(await admin.post(`${api}/patrocinios`, { data: { empresa: 'ZZ Ocupa', contacto_nombre: 'ZZ', telefono: '04140000000', modalidad: 'temporada', nivel_id: chico } }), 201)
  const antes = total()
  await sesiones()
  expect((await enviar({ nivel_id: String(chico) })).status()).toBe(409)
  expect(total()).toBe(antes)
})

test('sexta solicitud de la misma IP en una hora → 429', async () => {
  await sesiones()
  const ip = `${RED}.254`
  for (let i = 1; i <= 5; i++) expect((await enviar({ empresa: `ZZ Insistente ${i}`, sin_logo: 'true' }, ip)).status(), `envío ${i}`).toBe(201)
  expect((await enviar({}, ip)).status()).toBe(429)
})
