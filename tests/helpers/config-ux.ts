import type { Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from '../alta-helpers'

/**
 * Negocios ZZ propios del recorrido UX de Configuración. Nunca 33, 55 ni 87: se crean por slug y solo se tocan por id
 * resuelto de ESE slug.
 *  - zz-config-ux       → premium (Marcas, Colecciones, Landing), plan negocio_activo.
 *  - zz-config-ux-carta → plantilla carta (pestaña Carta en vez de Tema/Landing).
 */
export const SLUG_PREMIUM = 'zz-config-ux'
export const SLUG_CARTA = 'zz-config-ux-carta'

const PROHIBIDOS = new Set([33, 55, 87])

export interface NegocioUx { bid: number; adminId: number; slug: string }

const q = (s: string): string => s.replace(/'/g, "''")

/** Marcas de ejemplo (nombres reales de ciclismo, todas con prefijo de prueba en el término para poder limpiarlas). */
export const MARCAS_DEMO = [
  'Giant', 'Specialized', 'Trek', 'Shimano', 'SRAM', 'Garmin', 'Wahoo', 'Fox', 'Castelli', 'Oakley', 'Continental', 'Maxxis',
]

export function asegurarNegocio(slug: string, template: 'premium' | 'carta'): NegocioUx {
  let bid = Number(sql(`SELECT COALESCE(MAX(id),0) FROM businesses WHERE catalog_slug='${slug}'`))
  if (bid === 0) {
    sql(`INSERT INTO businesses (name,email,catalog_slug,catalog_active,catalog_title,onboarding_completed,segment,catalog_plan,catalog_template,settings,updated_at)
         VALUES ('ZZ Config UX ${template}','${slug}@zz.test','${slug}',1,'ZZ Config UX',1,'pruebas','negocio_activo','${template}','{}',NOW(3))`)
    bid = Number(sql(`SELECT id FROM businesses WHERE catalog_slug='${slug}'`))
    sql(`INSERT INTO users (business_id,name,email,password,role,updated_at) VALUES
         (${bid},'ZZ UX Admin','${slug}-admin@zz.test','!no-login','admin',NOW(3)),
         (${bid},'ZZ UX Cajero','${slug}-cajero@zz.test','!no-login','cashier',NOW(3))`)
    sql(`INSERT INTO payment_methods (business_id,name,type,is_active,is_financing,sort_order) VALUES
         (${bid},'Efectivo USD','cash',1,0,1),(${bid},'Zelle','zelle',1,0,2),(${bid},'Pago Móvil','transfer',1,0,3)`)
  }
  if (PROHIBIDOS.has(bid)) throw new Error(`El slug ${slug} resolvió al negocio ${bid}: prohibido`)
  const adminId = Number(sql(`SELECT id FROM users WHERE business_id=${bid} AND role='admin' ORDER BY id LIMIT 1`))
  return { bid, adminId, slug }
}

/** Deja las marcas del negocio exactamente como MARCAS_DEMO (orden 0..n, todas visibles). */
export function sembrarMarcas(bid: number): void {
  if (PROHIBIDOS.has(bid)) throw new Error('prohibido')
  sql(`UPDATE products SET brand_id=NULL WHERE business_id=${bid}`)
  sql(`DELETE FROM brands WHERE business_id=${bid}`)
  const filas = MARCAS_DEMO.map((m, i) => `(${bid},'${q(m)}','${q(m.toLowerCase())}',${i},1,NOW(3))`).join(',')
  sql(`INSERT INTO brands (business_id,name,search_term,\`order\`,visible,created_at) VALUES ${filas}`)
}

export async function sesionAdmin(page: Page, n: NegocioUx, base: string): Promise<void> {
  const token = await new SignJWT({ userId: n.adminId, businessId: n.bid, role: 'admin', name: 'ZZ UX Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await page.context().clearCookies()
  await page.context().addCookies([{ name: 'activopos_session', value: token, url: base }])
}
