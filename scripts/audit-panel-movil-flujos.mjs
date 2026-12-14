// Flujos con estado del panel en móvil (POS con carrito + cobro, Caja apertura/cierre, KDS, Mesas), con el mismo detector.
// Uso: node scripts/audit-panel-movil-flujos.mjs <fase> [baseUrl]   — requiere scripts/seed-panel-movil-fixtures.sql aplicado.
// Solo toca cash_registers abiertas del negocio ZZ 217 de la BD temporal.
import { chromium } from '@playwright/test'
import { SignJWT } from 'jose'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const FASE = process.argv[2] ?? 'despues'
const BASE = process.argv[3] ?? 'http://localhost:3109'
const BIZ = 217, ADMIN = 162, DB = process.env.AUDIT_DB ?? 'activopos_l1_tmp'
const OUT = path.resolve('.doc/capturas/panel-movil')
const VIEWS = [[390, 844], [360, 740]]
const sql = q => execFileSync('mysql', ['-uroot', '-h127.0.0.1', '-N', '-B', DB, '-e', q], { encoding: 'utf8' }).trim()
const cajaCerrada = () => sql(`UPDATE cash_registers SET closed_at=NOW(3), closing_amount_usd=0, closing_amount_bs=0 WHERE business_id=${BIZ} AND closed_at IS NULL`)
const cajaAbierta = () => { cajaCerrada(); sql(`INSERT INTO cash_registers (business_id,cashier_id,opening_amount_bs,opening_amount_usd,rate_at_open,opened_at) VALUES (${BIZ},${ADMIN},0,10,1081.8755,NOW(3))`) }

const env = fs.readFileSync('.env', 'utf8')
const secret = env.match(/^JWT_SECRET=(.*)$/m)[1].trim().replace(/^["']|["']$/g, '')
const token = await new SignJWT({ userId: ADMIN, businessId: BIZ, role: 'admin', name: 'ZZ Admin' })
  .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2h').sign(new TextEncoder().encode(secret))
// Mismo detector que la auditoría general (se extrae de su fuente para no duplicarlo).
const detectarSrc = fs.readFileSync('scripts/audit-panel-movil.mjs', 'utf8').match(/function detectar\(\) \{[\s\S]*?\r?\n\}\r?\n/)[0]

/** Extras de flujo: lo clave visible y no tapado, y cuántas columnas tiene la grilla de productos. */
function extras() {
  const tapado = el => { const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2
    if (r.width === 0 || x < 0 || y < 0 || x > innerWidth || y > innerHeight) return 'fuera de pantalla'
    const t = document.elementFromPoint(x, y); return t && (el === t || el.contains(t) || t.contains(el)) ? null : 'tapado por ' + (t?.className?.toString().slice(0, 40) ?? '?') }
  const out = { tapados: [] }
  // Solape: se muestrean 9 puntos de cada control visible; si algo ajeno queda encima en alguno, está tapado (p. ej. el botón de ayuda flotante).
  for (const c of document.querySelectorAll('button, a[href], input, select, textarea')) {
    const r = c.getBoundingClientRect(); if (r.width === 0 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue
    if (getComputedStyle(c).visibility === 'hidden' || c.closest('[aria-hidden="true"], [inert]')) continue
    const cubierto = [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]].map(([fx, fy]) => [r.left + r.width * fx, r.top + r.height * fy])
      .filter(([x, y]) => x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight)
      .map(([x, y]) => document.elementFromPoint(x, y)).find(t => t && !(c === t || c.contains(t) || t.contains(c) || (c.parentElement && c.parentElement.contains(t) && c.parentElement.querySelector('input, textarea, select'))))
    if (cubierto && cubierto.closest('[role="dialog"]') === null && c.closest('[role="dialog"]')) out.tapados.push('solape ' + (c.textContent || c.getAttribute('aria-label') || c.tagName).trim().slice(0, 30) + ' ← ' + (cubierto.getAttribute('aria-label') || cubierto.className.toString().slice(0, 30)))
    else if (cubierto && !c.closest('[role="dialog"]') && !document.querySelector('[role="dialog"]')) out.tapados.push('solape ' + (c.textContent || c.getAttribute('aria-label') || c.tagName).trim().slice(0, 30) + ' ← ' + (cubierto.getAttribute('aria-label') || cubierto.className.toString().slice(0, 30)))
  }
  const dlg = document.querySelector('[role="dialog"]')
  // Con el modal abierto se mide el modal (botón de confirmar y total); sin modal, la barra del carrito.
  const sels = dlg ? ['[role="dialog"] footer button:last-child, [role="dialog"] [class*="footer"] button:last-child', '[role="dialog"] [class*="total"]'] : ['button[class*="cobrar"]', '[class*="MobileCartBar_total"], [class*="totalUsd"]']
  for (const sel of sels) {
    const el = document.querySelector(sel); if (el) { const t = tapado(el); if (t) out.tapados.push(sel.slice(0, 40) + ': ' + t) }
  }
  const grid = document.querySelector('[class*="productGrid"], [class*="grid"]')
  if (grid) out.columnas = getComputedStyle(grid).gridTemplateColumns.split(' ').length
  return out
}

const ir = async (p, ruta) => { await p.goto(BASE + ruta, { waitUntil: 'domcontentloaded' }); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(3000) }
const PASOS = {
  pos_carrito: async p => { cajaAbierta(); await ir(p, '/pos'); await p.locator('[aria-label^="Agregar ZZ"]').first().waitFor({ timeout: 30000 })
    for (const n of ['Franela 200K Damas', 'Franela 200K Caballeros', 'Franela 200K Ni']) { await p.locator(`[aria-label^="Agregar ZZ ${n}"]`).first().click({ timeout: 8000 }); await p.waitForTimeout(400) } },
  pos_cobro: async p => { await PASOS.pos_carrito(p); await p.getByRole('button', { name: /^Cobrar/ }).first().click({ timeout: 8000 }); await p.waitForTimeout(1500) },
  caja_apertura: async p => { cajaCerrada(); await ir(p, '/caja') },
  caja_cierre: async p => { cajaAbierta(); await ir(p, '/caja'); await p.getByRole('button', { name: /Cerrar Caja/i }).first().click({ timeout: 8000 }); await p.waitForTimeout(1200) },
  kds: async p => ir(p, '/kds?vista=pedidos'),
  mesas: async p => ir(p, '/restaurante/mesas'),
}

const res = {}
const browser = await chromium.launch({ args: ['--no-sandbox'] })
for (const [w, h] of VIEWS) {
  const clave = `${w}x${h}`; res[clave] = {}
  const dir = path.join(OUT, FASE, clave); fs.mkdirSync(dir, { recursive: true })
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 })
  await ctx.addCookies([{ name: 'activopos_session', value: token, url: BASE }])
  const p = await ctx.newPage()
  for (const [nombre, paso] of Object.entries(PASOS)) {
    try {
      await paso(p)
      await p.addStyleTag({ content: 'nextjs-portal{display:none!important}' })
      await p.screenshot({ path: path.join(dir, 'flujo_' + nombre + '.png') })
      res[clave][nombre] = { ...(await p.evaluate(`(${detectarSrc.replace(/^function detectar/, 'function')})()`)), ...(await p.evaluate(extras)) }
    } catch (e) { res[clave][nombre] = { error: String(e).slice(0, 200) } }
  }
  await ctx.close()
}
await browser.close()
fs.writeFileSync(path.join(OUT, `flujos-${FASE}.json`), JSON.stringify(res, null, 1))
for (const [v, pantallas] of Object.entries(res)) for (const [n, r] of Object.entries(pantallas))
  console.log(v, n.padEnd(14), r.error ? 'ERROR ' + r.error : `scrollH=${r.scrollH ? 1 : 0} <44=${r.chicos.length} borde=${r.cortadosBorde.length} trunc=${r.truncados.length} scrollInt=${r.scrollInterno.length} in<16=${r.inputs16.length} modal=${r.modales.length} tapados=${r.tapados.length} cols=${r.columnas ?? '-'}`)
