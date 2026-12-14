import { execFileSync } from 'child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'fs'
import path from 'path'
import { test } from '@playwright/test'
import { expect } from './helpers/expect'
import sharp from 'sharp'
import { sql } from './alta-helpers'
import { ensureOwnBusinessA } from './helpers/own-business'

/** Siembra de activos y prospectos 2026. SOLO en base temporal: TEST_DB = la del server. Usa los logos reales. */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const DB = process.env.TEST_DB ?? ''
const LOGOS = process.env.LOGOS_200K ?? path.join('referencia_catalogo', 'vps', 'logos-200k-2026')
const { businessId: BID, slug: SLUG } = ensureOwnBusinessA({ guardarEnv: false })
const CARPETA = path.join('storage', 'tenants', String(BID), 'evento')

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })
test.skip(!existsSync(LOGOS), `No está la carpeta de logos (${LOGOS})`)

const sembrar = (...extra: string[]): string =>
  execFileSync('npx', ['ts-node', '--project', 'tests/tsconfig.json', 'scripts/_sembrar_patrocinio_200k.ts',
    '--business-id', String(BID), '--slug', SLUG, '--logos', LOGOS, ...extra],
  { encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, DB_NAME: DB } })

const conteo = (): string =>
  sql(`SELECT CONCAT_WS('|',
    (SELECT COUNT(*) FROM activos_patrocinio WHERE business_id=${BID} AND tipo='web'),
    (SELECT COUNT(*) FROM activos_patrocinio WHERE business_id=${BID} AND tipo='fisico'),
    (SELECT COUNT(*) FROM patrocinios WHERE business_id=${BID} AND estado='solicitud' AND nivel_id IS NULL AND precio_usd=0),
    (SELECT COUNT(*) FROM patrocinios WHERE business_id=${BID}),
    (SELECT COUNT(*) FROM patrocinio_activos WHERE business_id=${BID}))`)

test.beforeAll(() => {
  if (!DB || DB === 'activopos') throw new Error('Este spec escribe: define TEST_DB con una base TEMPORAL')
  rmSync(CARPETA, { recursive: true, force: true })
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET catalog_active=1, active=1, evento_enabled=1 WHERE id=${BID}`)
  sql(`INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,updated_at) VALUES (${BID},'${SLUG}','ZZ Siembra 200K',2027,'2027-09-08',NOW(3))`)
})

test.afterAll(() => {
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET evento_enabled=0 WHERE id=${BID}`)
  rmSync(CARPETA, { recursive: true, force: true })
})

test('simula por defecto: no escribe nada', () => {
  expect(sembrar()).toContain('SIMULACIÓN')
  expect(conteo()).toBe('0|0|0|0|0')
  expect(existsSync(CARPETA)).toBe(false)
})

test('--aplicar dos veces deja lo mismo, con los logos en WebP', async () => {
  expect(sembrar('--aplicar')).toContain('Hecho.')
  expect(conteo()).toBe('5|23|31|31|0')
  expect(sembrar('--aplicar')).toContain('Prospectos por crear: 0 (ya existen 31)')
  expect(conteo()).toBe('5|23|31|31|0')

  const archivos = readdirSync(CARPETA)
  expect(archivos).toHaveLength(31)
  for (const nombre of archivos) {
    // Desde memoria: sharp deja el archivo abierto y Windows no deja borrar la carpeta.
    const meta = await sharp(readFileSync(path.join(CARPETA, nombre))).metadata()
    expect(meta.format, nombre).toBe('webp')
    expect(Math.max(meta.width ?? 0, meta.height ?? 0), nombre).toBeLessThanOrEqual(800)
  }
})

test('ningún prospecto se ve: API pública vacía en todas las ubicaciones', async ({ request }) => {
  for (const ubicacion of ['portada_oficial', 'portada_franja', 'pagina', 'kit', 'pie', 'blog', 'galeria', 'reporte']) {
    const res = await request.get(`/api/public/evento/${SLUG}/patrocinantes?ubicacion=${ubicacion}`)
    expect(res.status(), ubicacion).toBe(200)
    expect((await res.json()).patrocinantes, ubicacion).toEqual([])
  }
  expect(await (await request.get(`/evento/${SLUG}/patrocinantes`)).text()).not.toContain('Banco del Tesoro')
})
