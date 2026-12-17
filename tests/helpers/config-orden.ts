import type { BrowserContext, Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from '../alta-helpers'

/**
 * Negocios ZZ del orden visual de Configuración. Nunca 33, 55 ni 87: se crean por slug y solo se tocan por id resuelto
 * de ESE slug.
 *  - zz-config-orden        → plantilla carta, módulo Restaurante y Modo Caja + Modo mesero (todo lo que suma secciones).
 *  - zz-config-orden-prem   → plantilla premium (Tema, Landing, Colecciones, Marcas, Envíos).
 */
export const SLUG_CARTA = 'zz-config-orden'
export const SLUG_PREMIUM = 'zz-config-orden-prem'
export const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'

const PROHIBIDOS = new Set([33, 55, 87])

export interface NegocioOrden { bid: number; adminId: number; slug: string }

export function asegurarNegocio(slug: string, template: 'premium' | 'carta'): NegocioOrden {
  let bid = Number(sql(`SELECT COALESCE(MAX(id),0) FROM businesses WHERE catalog_slug='${slug}'`))
  if (bid === 0) {
    sql(`INSERT INTO businesses (name,email,catalog_slug,catalog_active,catalog_title,onboarding_completed,segment,catalog_plan,catalog_template,settings,updated_at)
         VALUES ('ZZ Config Orden ${template}','${slug}@zz.test','${slug}',1,'ZZ Config Orden',1,'pruebas','negocio_activo','${template}','{}',NOW(3))`)
    bid = Number(sql(`SELECT id FROM businesses WHERE catalog_slug='${slug}'`))
    sql(`INSERT INTO users (business_id,name,email,password,role,updated_at) VALUES
         (${bid},'ZZ Orden Admin','${slug}-admin@zz.test','!no-login','admin',NOW(3)),
         (${bid},'ZZ Orden Cajero','${slug}-cajero@zz.test','!no-login','cashier',NOW(3))`)
    sql(`INSERT INTO payment_methods (business_id,name,type,currency,is_active,is_financing,sort_order) VALUES
         (${bid},'Efectivo USD','cash','USD',1,0,1),(${bid},'Zelle','zelle','USD',1,0,2),(${bid},'Pago Móvil','transfer','VES',1,0,3),
         (${bid},'Efectivo Bs','cash','VES',1,0,4)`)
  }
  if (PROHIBIDOS.has(bid)) throw new Error(`El slug ${slug} resolvió al negocio ${bid}: prohibido`)
  const flags = template === 'carta'
    ? `restaurante_enabled=1, reservas_enabled=1, catalog_plan='operacion', settings=JSON_SET(COALESCE(settings,'{}'),'$.pos_modo_cuentas',true,'$.pos_modo_mesero',true)`
    : `restaurante_enabled=0, reservas_enabled=0`
  sql(`UPDATE businesses SET active=1, subscription_active=1, catalog_template='${template}', ${flags} WHERE id=${bid}`)
  const adminId = Number(sql(`SELECT id FROM users WHERE business_id=${bid} AND role='admin' ORDER BY id LIMIT 1`))
  return { bid, adminId, slug }
}

export function assertNegocio(bid: number): void {
  if (PROHIBIDOS.has(bid)) throw new Error('prohibido')
  const slug = sql(`SELECT catalog_slug FROM businesses WHERE id=${bid}`)
  if (!slug.startsWith('zz-config-orden')) throw new Error(`El negocio ${bid} no es de pruebas de orden`)
}

export async function tokenAdmin(n: NegocioOrden): Promise<string> {
  return new SignJWT({ userId: n.adminId, businessId: n.bid, role: 'admin', name: 'ZZ Orden Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}

export async function sesionAdmin(ctx: BrowserContext, n: NegocioOrden): Promise<void> {
  await ctx.clearCookies()
  await ctx.addCookies([{ name: 'activopos_session', value: await tokenAdmin(n), url: BASE }])
}

/** Nombre visible de cada control editable dentro de `root` (lo que ve el dueño): etiqueta, aria-label o placeholder. */
export async function nombresDeControles(page: Page, root: string): Promise<string[]> {
  return page.locator(root).evaluate((el) => {
    const sel = 'input:not([type=hidden]):not([type=file]), select, textarea, [role=switch], button[aria-pressed], [role=radio]'
    const out: string[] = []
    const limpiar = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim()
    el.querySelectorAll<HTMLElement>(sel).forEach((c) => {
      let n = limpiar(c.getAttribute('aria-label'))
      if (!n && c.id) n = limpiar(el.ownerDocument.querySelector(`label[for="${CSS.escape(c.id)}"]`)?.textContent)
      if (!n) n = limpiar(c.closest('label')?.textContent)
      if (!n && c.getAttribute('aria-labelledby')) n = limpiar(el.ownerDocument.getElementById(c.getAttribute('aria-labelledby') as string)?.textContent)
      if (!n) n = limpiar(c.getAttribute('placeholder'))
      if (!n) n = limpiar(c.textContent)
      if (n) out.push(n.slice(0, 80))
    })
    return out
  })
}
