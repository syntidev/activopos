import { execFileSync } from 'child_process'
import { existsSync, rmSync } from 'fs'
import path from 'path'
import { test, type APIRequestContext } from '@playwright/test'
import { expect } from './helpers/expect'
import { sql } from './alta-helpers'
import { ensureOwnBusinessA } from './helpers/own-business'
import { servirStorage } from './helpers/storage-publico'

/** Paquetes y demo visible del 200K. SOLO en base temporal: TEST_DB = la del server. El negocio propio hace de OnBike. */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const DB = process.env.TEST_DB ?? ''
const LOGOS = process.env.LOGOS_200K ?? path.join('referencia_catalogo', 'vps', 'logos-200k-2026')
const { businessId: BID, slug: SLUG } = ensureOwnBusinessA({ guardarEnv: false })
const CARPETA = path.join('storage', 'tenants', String(BID), 'evento')

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })
test.skip(!existsSync(LOGOS), `No está la carpeta de logos (${LOGOS})`)

const correr = (script: string, args: string[]): string =>
  execFileSync('npx', ['ts-node', '-r', './scripts/register-paths.cjs', '--project', 'tests/tsconfig.json', `scripts/${script}`, ...args],
    { encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, DB_NAME: DB } })

const demo = (...extra: string[]): string => correr('_demo_paquetes_200k.ts', ['--business-id', String(BID), '--slug', SLUG, ...extra])

const cuenta = (tabla: string, extra = '1=1'): number => Number(sql(`SELECT COUNT(*) FROM ${tabla} WHERE business_id=${BID} AND ${extra}`))

const limpiar = (): void => {
  sql(`DELETE FROM patrocinios WHERE business_id=${BID}`)
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET evento_enabled=0 WHERE id=${BID}`)
  rmSync(CARPETA, { recursive: true, force: true })
}

let quitarStorage: () => void = () => {}
test.beforeAll(() => { quitarStorage = servirStorage() })
test.afterAll(() => { quitarStorage() })

test.beforeAll(() => {
  if (!DB || DB === 'activopos') throw new Error('Este spec escribe: define TEST_DB con una base TEMPORAL')
  limpiar()
  sql(`UPDATE businesses SET catalog_active=1, active=1, reservas_enabled=0, kit200k_config=NULL, evento_enabled=1 WHERE id=${BID}`)
  sql(`INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,updated_at) VALUES (${BID},'${SLUG}','ZZ Demo 200K',2027,'2027-09-08',NOW(3))`)
  correr('_sembrar_patrocinio_200k.ts', ['--business-id', String(BID), '--slug', SLUG, '--logos', LOGOS, '--aplicar'])
})

test.afterAll(limpiar)

/** Cuántos patrocinantes muestra la API pública en cada ubicación. */
async function visibles(request: APIRequestContext): Promise<Record<string, number>> {
  const salida: Record<string, number> = {}
  for (const ubicacion of ['portada_oficial', 'portada_franja', 'pie', 'kit', 'pagina']) {
    const res = await request.get(`/api/public/evento/${SLUG}/patrocinantes?ubicacion=${ubicacion}`)
    expect(res.status(), ubicacion).toBe(200)
    salida[ubicacion] = ((await res.json()) as { patrocinantes: unknown[] }).patrocinantes.length
  }
  return salida
}

const NADIE = { portada_oficial: 0, portada_franja: 0, pie: 0, kit: 0, pagina: 0 }

test('simula por defecto: no escribe y nadie se ve', async ({ request }) => {
  const salida = demo()
  expect(salida).toContain('SIMULACIÓN')
  expect(salida).toContain('Patrocinantes que quedan VISIBLES en el sitio: 10')
  expect(salida).toContain('"Muro de patrocinantes": 8 → 29')
  expect(cuenta('patrocinio_niveles')).toBe(0)
  expect(await visibles(request)).toEqual(NADIE)
})

test('--aplicar dos veces: 8 paquetes, 10 visibles en sus ubicaciones y 21 invisibles', async ({ request }) => {
  for (const vez of [1, 2]) {
    expect(demo('--aplicar'), `vez ${vez}`).toContain('Hecho.')
    expect(cuenta('patrocinio_niveles')).toBe(8)
    expect(cuenta('patrocinio_nivel_activos')).toBe(31)
    expect(cuenta('patrocinios', "estado='activo'")).toBe(10)
    expect(cuenta('patrocinios', "estado='solicitud' AND nivel_id IS NULL")).toBe(21)
    expect(cuenta('patrocinio_cuotas', "periodo='temporada' AND pagado=1")).toBe(10)
    expect(cuenta('patrocinio_pagos', "metodo='DEMO' AND referencia='DEMO-200K'")).toBe(10)
    expect(cuenta('patrocinio_activos', 'suelto=1')).toBe(4)
    expect(cuenta('activos_patrocinio', 'precio_usd=350')).toBe(4)
    expect(cuenta('activos_patrocinio', 'precio_usd=400')).toBe(2)
  }
  expect(sql(`SELECT GROUP_CONCAT(cupos ORDER BY orden) FROM activos_patrocinio WHERE business_id=${BID} AND tipo='web'`)).toBe('1,14,8,29,10')
  expect(await visibles(request)).toEqual({ portada_oficial: 1, portada_franja: 4, pie: 5, kit: 2, pagina: 10 })
  const muro = await (await request.get(`/evento/${SLUG}/patrocinantes`)).text()
  expect(muro).toContain('Banco del Tesoro')
  expect(muro).not.toContain('Lumalac')
})

test('--revertir-demo: simula; con --aplicar deja 0 visibles y respeta los pagos reales', async ({ request }) => {
  // Un trato real encima de la demo: no se puede borrar su dinero.
  sql(`UPDATE patrocinio_pagos g JOIN patrocinio_cuotas c ON c.id=g.cuota_id JOIN patrocinios p ON p.id=c.patrocinio_id
       SET g.metodo='Zelle' WHERE p.business_id=${BID} AND p.empresa='Tissot'`)
  expect(demo('--revertir-demo')).toContain('SIMULACIÓN')
  expect(cuenta('patrocinio_pagos')).toBe(10)

  expect(demo('--revertir-demo', '--aplicar')).toContain('Demo revertida.')
  expect(cuenta('patrocinio_pagos')).toBe(1)
  expect(cuenta('patrocinios', "estado='activo'")).toBe(1)
  expect(cuenta('patrocinios', "estado='solicitud' AND nivel_id IS NULL AND precio_usd=0")).toBe(30)
  expect(cuenta('patrocinio_niveles')).toBe(8)
  expect(cuenta('activos_patrocinio')).toBe(28)

  sql(`UPDATE patrocinio_pagos SET metodo='DEMO' WHERE business_id=${BID}`)
  demo('--revertir-demo', '--aplicar')
  expect(cuenta('patrocinio_pagos') + cuenta('patrocinio_cuotas') + cuenta('patrocinio_activos')).toBe(0)
  expect(await visibles(request)).toEqual(NADIE)
})
