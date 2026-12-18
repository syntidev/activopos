import { test, expect, request as pwRequest } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { ensureIsolationTenant } from './d-tenant'

/**
 * GET /api/payment-methods/cobro devuelve los datos de cobro del negocio de la SESIÓN, nunca los de otro
 * (antes: findFirst sin where sobre Business = el primer negocio de la tabla).
 * Tenants de prueba ZZ D (267 y 312): solo se escribe cobro_data en ellos y se restaura al final.
 * E2E_BASE_URL obligatoria (servidor de ESTA carpeta).
 */
const BASE = process.env.E2E_BASE_URL ?? ''
if (!BASE) throw new Error('cobro-tenant.spec: falta E2E_BASE_URL (servidor de ESTA carpeta)')

const TENANTS = [
  { id: 267, phone: '04140000267' },
  { id: ensureIsolationTenant().businessId, phone: '04140000312' }, // "ZZ D Aislamiento" (era el 312 fijo de la PC de Carlos)
]
const previous = new Map<number, string>()

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })

test.beforeAll(() => {
  for (const { id, phone } of TENANTS) {
    const name = sql(`SELECT name FROM businesses WHERE id=${id}`)
    if (!name.startsWith('ZZ D')) throw new Error(`El negocio ${id} ("${name}") no es de pruebas ZZ D`)
    previous.set(id, sql(`SELECT IFNULL(HEX(cobro_data),'') FROM businesses WHERE id=${id}`))
    sql(`UPDATE businesses SET cobro_data='{"pago_movil":{"telefono":"${phone}"}}' WHERE id=${id}`)
  }
})

test.afterAll(() => {
  for (const [id, hex] of previous) {
    sql(`UPDATE businesses SET cobro_data=${hex ? `UNHEX('${hex}')` : 'NULL'} WHERE id=${id}`)
  }
})

for (const role of ['admin', 'cashier']) {
  test(`cada negocio recibe sus propios datos de cobro (${role})`, async () => {
    for (const { id, phone } of TENANTS) {
      const jwt = await new SignJWT({ userId: 212, businessId: id, role, name: 'ZZ D' })
        .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
        .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
      const api = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${jwt}` } })
      const res = await api.get('/api/payment-methods/cobro')
      expect(res.status()).toBe(200)
      const body = await res.json()
      expect(body.business_name).toBe(sql(`SELECT name FROM businesses WHERE id=${id}`))
      expect(body.cobro_data).toEqual({ pago_movil: { telefono: phone } })
      await api.dispose()
    }
  })
}
