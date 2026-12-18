import { execFileSync } from 'child_process'
import path from 'path'
import { rmSync } from 'fs'
import { test, request as pwRequest, type APIRequestContext, type APIResponse } from '@playwright/test'
import { expect } from './helpers/expect'
import { SignJWT } from 'jose'
import sharp from 'sharp'
import { envValue, sql } from './alta-helpers'
import { ensureOwnBusinessA } from './helpers/own-business'
import { businessDateKey, shiftDateKey } from '../src/lib/business-day'

/**
 * Puntos de hidratación (L1-A): API admin, API pública, marcas, publicación del organizador y siembra. SOLO en una base temporal: TEST_DB =
 * la base del dev server (:3001), arrancado con CUSTOM_DOMAINS="200k.zza.test=zza-pruebas:evento".
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const DB = process.env.TEST_DB ?? ''
const { businessId: BID, adminId: ADMIN, cashierId: CAJERO, slug: SLUG } = ensureOwnBusinessA({ guardarEnv: false })
const HOY = businessDateKey()

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

let admin: APIRequestContext
let cajero: APIRequestContext
let anonimo: APIRequestContext
let otro: APIRequestContext
let otroId = 0
let api = ''
const id = { p1: 0, p2: 0, p3: 0 }

interface Marca { empresa: string; logo: string | null; url: string | null }
interface MarcaAdmin { patrocinio_id: number; principal: boolean; visible: boolean }
interface Punto { id: number; numero: number; nombre: string; km: number; lugar: string; servicios: string[]; visible: boolean; orden: number; marcas: MarcaAdmin[] }
interface Publico { numero: number; nombre: string; km: number; principal: Marca | null; marcas: Marca[] }

const ctx = async (userId: number, businessId: number, role: string) => {
  const token = await new SignJWT({ userId, businessId, role, name: 'ZZA Puntos' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${token}` } })
}

/** Los scripts bloquean el proceso varios segundos y el socket keep-alive se cae: sesiones nuevas. */
const sesiones = async (): Promise<void> => {
  admin = await ctx(ADMIN, BID, 'admin')
  cajero = await ctx(CAJERO, BID, 'cashier')
  otro = await ctx(ADMIN, otroId, 'admin')
  anonimo = await pwRequest.newContext({ baseURL: BASE })
}

const script = (nombre: string, ...args: string[]): string =>
  execFileSync(process.execPath, [path.join('node_modules', 'ts-node', 'dist', 'bin.js'), '-r', './scripts/register-paths.cjs', '--project', 'tests/tsconfig.json', `scripts/${nombre}`, ...args],
    // JWT_SECRET: el script carga solo .env (dotenv/config); en la nube solo existe .env.local y sin él falla al importar src/lib.
    { env: { ...process.env, DB_NAME: DB, JWT_SECRET: envValue('JWT_SECRET') }, encoding: 'utf8' })

async function json<T = Record<string, unknown>>(res: APIResponse, status = 200): Promise<T> {
  const text = await res.text()
  expect(res.status(), text).toBe(status)
  return JSON.parse(text) as T
}

const nuevo = (extra: Record<string, unknown> = {}) => ({ nombre: 'ZZ Punto', km: 30.5, lugar: 'Plaza Bolívar', servicios: ['agua', 'gel'], ...extra })
const crear = async (extra: Record<string, unknown> = {}): Promise<Punto> =>
  (await json<{ punto: Punto }>(await admin.post(`${api}/puntos`, { data: nuevo(extra) }), 201)).punto
const publicos = async (): Promise<{ hidrataciones: number; puntos: Publico[] }> =>
  json(await anonimo.get(`/api/public/evento/${SLUG}/puntos`))
const nombresPie = async (): Promise<string[]> =>
  (await json<{ patrocinantes: { empresa: string }[] }>(await anonimo.get(`/api/public/evento/${SLUG}/patrocinantes?ubicacion=pie`))).patrocinantes.map(p => p.empresa)
const cuenta = (tabla: string, where: string): number => Number(sql(`SELECT COUNT(*) FROM ${tabla} WHERE business_id=${BID} AND ${where}`))

test.beforeAll(async () => {
  test.setTimeout(120_000)
  if (!DB || DB === 'activopos') throw new Error('Este spec escribe: define TEST_DB con una base TEMPORAL')
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET evento_enabled=0 WHERE id=${BID}`)
  sql("DELETE FROM businesses WHERE catalog_slug='zz-otro-puntos'")
  sql(`UPDATE businesses SET catalog_active=1, active=1 WHERE id=${BID}`)
  sql(`INSERT INTO businesses (name,email,catalog_slug,evento_enabled,settings,updated_at) VALUES ('ZZ Otro','zz-otro-puntos@zza.test','zz-otro-puntos',1,'{}',NOW(3))`)
  otroId = Number(sql("SELECT id FROM businesses WHERE catalog_slug='zz-otro-puntos'"))
  script('_sembrar_evento_200k.ts', `--slug=${SLUG}`, '--fecha=2027-09-08', '--aplicar')
  await sesiones()
  const { eventos } = await json<{ eventos: { id: number }[] }>(await admin.get('/api/evento'))
  api = `/api/evento/${eventos[0].id}`
})

test.afterAll(() => {
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET evento_enabled=0, kit200k_config=NULL WHERE id=${BID}`)
  sql("DELETE FROM businesses WHERE catalog_slug='zz-otro-puntos'")
  rmSync(path.join('storage', 'tenants', String(BID), 'evento'), { recursive: true, force: true })
})

test('quién no entra: sin sesión, cajero y otro negocio', async () => {
  expect((await anonimo.get(`${api}/puntos`, { maxRedirects: 0 })).status()).toBe(307)
  expect((await cajero.get(`${api}/puntos`)).status()).toBe(403)
  expect((await cajero.post(`${api}/puntos`, { data: nuevo() })).status()).toBe(403)
  expect((await otro.get(`${api}/puntos`)).status()).toBe(404)
  expect((await otro.post(`${api}/puntos`, { data: nuevo() })).status()).toBe(404)
  expect(cuenta('evento_puntos', '1=1')).toBe(0)
})

test('crear: informativo, nace oculto, sin activos ni cupos; se valida todo', async () => {
  const p1 = await crear({ nombre: 'Hidratación Uno', km: 40 })
  id.p1 = p1.id
  expect(p1).toMatchObject({ numero: 1, nombre: 'Hidratación Uno', km: 40, servicios: ['agua', 'gel'], visible: false, marcas: [] })
  expect(cuenta('activos_patrocinio', "ubicacion='punto_hidratacion'")).toBe(0)

  const malo = async (data: Record<string, unknown>, status: number) =>
    expect((await admin.post(`${api}/puntos`, { data: nuevo(data) })).status(), JSON.stringify(data)).toBe(status)
  await malo({ km: 200.1 }, 422)
  await malo({ km: 10.55 }, 400)
  await malo({ km: -1 }, 400)
  await malo({ servicios: ['sopa'] }, 400)
  await malo({ lugar: '' }, 400)
  await malo({ business_id: otroId }, 400)
  await malo({ cupos_marcas: 8 }, 400)
  await malo({ numero: 1 }, 409)

  const p2 = await crear({ nombre: 'Hidratación Dos', km: 10, visible: true })
  const p3 = await crear({ nombre: 'Hidratación Tres', km: 20, visible: true, lat: 10.95, lng: -63.85, referencia: 'Frente a la plaza' })
  id.p2 = p2.id
  id.p3 = p3.id
  expect([p2.numero, p3.numero]).toEqual([2, 3])
  expect(p3).toMatchObject({ lat: 10.95, lng: -63.85 })
})

test('editar y reordenar', async () => {
  const url = (n: number) => `${api}/puntos/${n}`
  const { punto } = await json<{ punto: Punto }>(await admin.patch(url(id.p1), { data: { nombre: 'Hidratación Meta', km: 150, servicios: ['agua'], visible: true } }))
  expect(punto).toMatchObject({ nombre: 'Hidratación Meta', km: 150, servicios: ['agua'], visible: true })
  expect((await admin.patch(url(id.p1), { data: { km: 300 } })).status()).toBe(422)
  expect((await admin.patch(url(id.p1), { data: { lugar: '' } })).status()).toBe(400)
  expect((await admin.patch(url(id.p1), { data: { business_id: otroId } })).status()).toBe(400)
  expect((await admin.patch(url(id.p1), { data: { numero: 2 } })).status()).toBe(409)
  expect((await otro.patch(url(id.p1), { data: { nombre: 'Tomado' } })).status()).toBe(404)
  expect((await admin.patch(url(99999999), { data: { nombre: 'X' } })).status()).toBe(404)

  // La distancia sale de cifras.kilometros cuando el evento la declara.
  await json(await admin.patch(api, { data: { cifras: { kilometros: 100 } } }))
  expect((await admin.patch(url(id.p1), { data: { km: 120 } })).status()).toBe(422)
  expect((await admin.post(`${api}/puntos`, { data: nuevo({ km: 120 }) })).status()).toBe(422)
  await json(await admin.patch(api, { data: { cifras: null } }))

  const orden = (ids: number[]) => admin.put(`${api}/puntos/orden`, { data: { ids } })
  const { puntos } = await json<{ puntos: Punto[] }>(await orden([id.p3, id.p1, id.p2]))
  expect(puntos.map(p => p.id)).toEqual([id.p3, id.p1, id.p2])
  expect((await orden([id.p1, id.p1])).status()).toBe(400)
  expect((await orden([id.p1, 99999999])).status()).toBe(404)
  expect((await otro.put(`${api}/puntos/orden`, { data: { ids: [id.p1] } })).status()).toBe(404)
  const lista = await json<{ puntos: Punto[]; max: number; distancia_km: number }>(await admin.get(`${api}/puntos`))
  expect(lista.puntos.map(p => p.id)).toEqual([id.p3, id.p1, id.p2])
  expect(lista).toMatchObject({ max: 20, distancia_km: 200 })
})

test('pública: solo visibles, por km, caché corto, sin marcas', async () => {
  const res = await anonimo.get(`/api/public/evento/${SLUG}/puntos`)
  expect(res.headers()['cache-control']).toContain('s-maxage=60')
  const { hidrataciones, puntos } = await json<{ hidrataciones: number; puntos: Publico[] }>(res)
  expect(hidrataciones).toBe(3)
  expect(puntos.map(p => p.km)).toEqual([10, 20, 150])
  expect(puntos.every(p => p.principal === null && p.marcas.length === 0)).toBe(true)

  await json(await admin.patch(`${api}/puntos/${id.p3}`, { data: { visible: false } }))
  expect((await publicos()).puntos.map(p => p.km)).toEqual([10, 150])
  expect((await publicos()).hidrataciones).toBe(2)
  await json(await admin.patch(`${api}/puntos/${id.p3}`, { data: { visible: true } }))
  expect((await anonimo.get('/api/public/evento/no-existe-zz/puntos')).status()).toBe(404)
})

test('marcas y publicación del organizador: solo sale lo autorizado o pagado', async () => {
  const png = await sharp({ create: { width: 40, height: 20, channels: 4, background: '#ff0000' } }).png().toBuffer()
  const activoPie = (await json<{ activo: { id: number } }>(await admin.post(`${api}/activos`, {
    data: { tipo: 'web', nombre: 'ZZ Pie', ubicacion: 'pie', precio_usd: 1, cupos: 20 },
  }), 201)).activo.id
  const marca = async (n: number): Promise<number> => {
    const alta = await json<{ patrocinio: { id: number } }>(await admin.post(`${api}/patrocinios`, {
      data: { empresa: `ZZ Marca ${n}`, contacto_nombre: 'ZZ Contacto', telefono: '0414-555.12.34', modalidad: 'temporada', precio_usd: 50, activo_ids: [activoPie], url_destino: 'https://example.com/zz' },
    }), 201)
    await json(await admin.post(`${api}/patrocinios/${alta.patrocinio.id}/logo`, { multipart: { file: { name: 'a.png', mimeType: 'image/png', buffer: png } } }), 201)
    return alta.patrocinio.id
  }
  const ids: number[] = []
  for (let n = 1; n <= 8; n++) ids.push(await marca(n))
  const asignar = (punto: number, patrocinio_ids: number[], principal_id?: number | null) =>
    admin.put(`${api}/puntos/${punto}/marcas`, { data: { patrocinio_ids, ...(principal_id === undefined ? {} : { principal_id }) } })
  const delPunto2 = async () => (await publicos()).puntos.find(p => p.numero === 2)
  const publicar = (n: number, data: Record<string, unknown>) => admin.post(`${api}/patrocinios/${n}/publicacion`, { data })

  // Asignar: validaciones y aislamiento.
  expect((await asignar(id.p2, [ids[0], ids[0]])).status()).toBe(400)
  expect((await asignar(id.p2, [ids[0]], ids[1])).status()).toBe(400)
  expect((await asignar(id.p2, [99999999])).status()).toBe(404)
  expect((await asignar(id.p2, Array.from({ length: 31 }, (_, i) => i + 1))).status()).toBe(400)
  expect((await otro.put(`${api}/puntos/${id.p2}/marcas`, { data: { patrocinio_ids: [ids[0]] } })).status()).toBe(404)
  const { punto } = await json<{ punto: Punto }>(await asignar(id.p2, ids, ids[2]))
  expect(punto.marcas).toHaveLength(8)
  expect(punto.marcas.filter(m => m.principal).map(m => m.patrocinio_id)).toEqual([ids[2]])
  expect(punto.marcas.every(m => !m.visible)).toBe(true)

  // Asignadas pero sin pago ni autorización: no sale ninguna.
  expect(await delPunto2()).toMatchObject({ principal: null, marcas: [] })
  expect(await nombresPie()).toEqual([])

  // El organizador autoriza 7: salen 7 logos, en la web de puntos y en la zona "pie".
  expect((await publicar(ids[0], { publicado: true })).status()).toBe(400)
  expect((await publicar(ids[0], { publicado: true, nota: '' })).status()).toBe(400)
  expect((await otro.post(`${api}/patrocinios/${ids[0]}/publicacion`, { data: { publicado: true, nota: 'x' } })).status()).toBe(404)
  for (const n of ids.slice(0, 7)) await json(await publicar(n, { publicado: true, nota: 'Daniel, 2026-12-12' }))
  const siete = await delPunto2()
  expect(siete?.marcas).toHaveLength(7)
  expect(siete?.marcas.map(m => m.empresa)).not.toContain('ZZ Marca 8')
  expect(siete?.marcas.every(m => /^\/storage\/tenants\/\d+\/evento\/[0-9a-f-]+\.webp$/.test(m.logo ?? ''))).toBe(true)
  expect(siete?.principal).toMatchObject({ empresa: 'ZZ Marca 3', url: `/evento/${SLUG}/r/${ids[2]}?u=punto_hidratacion` })
  expect(siete?.marcas[0]).toEqual(siete?.principal)
  expect((await nombresPie()).sort()).toEqual(ids.slice(0, 7).map((_, i) => `ZZ Marca ${i + 1}`))
  // El clic también lo respeta: autorizada redirige, no autorizada → 404.
  expect((await anonimo.get(`/evento/${SLUG}/r/${ids[0]}?u=punto_hidratacion`, { maxRedirects: 0 })).status()).toBe(302)
  expect((await anonimo.get(`/evento/${SLUG}/r/${ids[7]}?u=punto_hidratacion`, { maxRedirects: 0 })).status()).toBe(404)
  // Los otros puntos no heredan marcas.
  expect((await publicos()).puntos.filter(p => p.marcas.length > 0)).toHaveLength(1)

  // Una sola principal: cambiarla deja una.
  const cambio = await json<{ punto: Punto }>(await asignar(id.p2, ids, ids[0]))
  expect(cambio.punto.marcas.filter(m => m.principal).map(m => m.patrocinio_id)).toEqual([ids[0]])
  // Si la principal no se puede mostrar, no hay "Presentado por"; el resto sigue.
  await json(await publicar(ids[0], { publicado: false }))
  expect(await delPunto2()).toMatchObject({ principal: null })
  expect((await delPunto2())?.marcas).toHaveLength(6)
  await json(await publicar(ids[0], { publicado: true, nota: 'Daniel, de nuevo' }))

  // publicado_hasta vencido → no sale; por defecto rige hasta fecha del evento + 15 días.
  const guardada = sql(`SELECT DATE_FORMAT(publicado_hasta,'%Y-%m-%d') FROM patrocinios WHERE id=${ids[1]}`)
  expect(guardada).toBe(shiftDateKey('2027-09-08', 15))
  sql(`UPDATE patrocinios SET publicado_hasta='${shiftDateKey(HOY, -1)}' WHERE id=${ids[1]}`)
  expect((await delPunto2())?.marcas.map(m => m.empresa)).not.toContain('ZZ Marca 2')
  sql(`UPDATE patrocinios SET publicado_hasta='${HOY}' WHERE id=${ids[1]}`)
  expect((await delPunto2())?.marcas.map(m => m.empresa)).toContain('ZZ Marca 2')

  // Regla de pago de L2 intacta: pagar hace visible a la 8 sin autorización.
  await json(await admin.post(`${api}/patrocinios/${ids[7]}/pago`, { data: { monto: 50, metodo: 'Zelle', fecha: HOY } }))
  expect((await delPunto2())?.marcas.map(m => m.empresa)).toContain('ZZ Marca 8')

  // Rechazado nunca se publica.
  const alta = await json<{ patrocinio: { id: number } }>(await admin.post(`${api}/patrocinios`, {
    data: { empresa: 'ZZ Rechazada', contacto_nombre: 'ZZ', telefono: '0414-555.12.34', modalidad: 'temporada', precio_usd: 10 },
  }), 201)
  await json(await admin.post(`${api}/patrocinios/${alta.patrocinio.id}/estado`, { data: { accion: 'rechazar', motivo: 'ZZ prueba' } }))
  expect((await publicar(alta.patrocinio.id, { publicado: true, nota: 'x' })).status()).toBe(422)

  // Borrar el punto no borra los patrocinios.
  await json(await admin.delete(`${api}/puntos/${id.p2}`))
  expect((await admin.delete(`${api}/puntos/${id.p2}`)).status()).toBe(404)
  expect((await otro.delete(`${api}/puntos/${id.p1}`)).status()).toBe(404)
  expect(cuenta('patrocinios', `id IN (${ids.join(',')})`)).toBe(8)
  expect(cuenta('evento_punto_marcas', `punto_id=${id.p2}`)).toBe(0)
  expect((await publicos()).puntos.find(p => p.numero === 2)).toBeUndefined()
})

test('máximo 20 puntos', async () => {
  const actuales = cuenta('evento_puntos', '1=1')
  for (let i = actuales; i < 20; i++) await crear({ nombre: `ZZ Relleno ${i}`, km: i })
  expect(cuenta('evento_puntos', '1=1')).toBe(20)
  expect((await admin.post(`${api}/puntos`, { data: nuevo() })).status()).toBe(422)
  expect(cuenta('evento_puntos', '1=1')).toBe(20)
})

test('siembra: simula, crea 7 puntos vacíos y ocultos, idempotente', async () => {
  sql(`DELETE FROM evento_puntos WHERE business_id=${BID}`)
  const args = ['--business-id', String(BID), '--slug', SLUG]
  expect(script('_sembrar_puntos_200k.ts', ...args)).toContain('SIMULACIÓN')
  expect(cuenta('evento_puntos', '1=1')).toBe(0)
  script('_sembrar_puntos_200k.ts', ...args, '--aplicar')
  expect(script('_sembrar_puntos_200k.ts', ...args, '--aplicar')).toContain('ninguno')
  await sesiones()

  expect(cuenta('evento_puntos', '1=1')).toBe(7)
  expect(sql(`SELECT GROUP_CONCAT(numero ORDER BY numero) FROM evento_puntos WHERE business_id=${BID}`)).toBe('1,2,3,4,5,6,7')
  expect(cuenta('evento_puntos', "visible=0 AND km=0 AND lugar='' AND nombre=CONCAT('Punto ',numero)")).toBe(7)
  expect(cuenta('evento_punto_marcas', '1=1')).toBe(0)
  expect(cuenta('activos_patrocinio', "ubicacion='punto_hidratacion'")).toBe(0)
  expect((await publicos()).hidrataciones).toBe(0)

  // Completarlo en el panel: sin lugar no se publica; con lugar sí.
  const { puntos } = await json<{ puntos: Punto[] }>(await admin.get(`${api}/puntos`))
  const primero = puntos[0].id
  expect((await admin.patch(`${api}/puntos/${primero}`, { data: { visible: true } })).status()).toBe(422)
  await json(await admin.patch(`${api}/puntos/${primero}`, { data: { visible: true, lugar: 'Salida', km: 5 } }))
  expect((await publicos()).puntos).toMatchObject([{ numero: 1, km: 5, principal: null, marcas: [] }])
})
