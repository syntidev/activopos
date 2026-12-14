// Auditoría del panel en móvil: capturas + detección automática por pantalla.
// Uso: node scripts/audit-panel-movil.mjs <antes|despues> [baseUrl]
// Requiere un dev server contra un tenant de pruebas (ZZ). Sesión firmada con JWT_SECRET del .env.
import { chromium } from '@playwright/test'
import { SignJWT } from 'jose'
import fs from 'node:fs'
import path from 'node:path'

const FASE = process.argv[2] ?? 'antes'
const BASE = process.argv[3] ?? 'http://localhost:3109'
const BIZ = Number(process.env.AUDIT_BUSINESS_ID ?? 217)
const ADMIN = Number(process.env.AUDIT_ADMIN_ID ?? 162)
const OUT = path.resolve('.doc/capturas/panel-movil')
const VIEWS = [[390, 844], [360, 740], [1280, 800]]

const env = fs.readFileSync('.env', 'utf8')
const secret = env.match(/^JWT_SECRET=(.*)$/m)[1].trim().replace(/^["']|["']$/g, '')
const token = await new SignJWT({ userId: ADMIN, businessId: BIZ, role: 'admin', name: 'ZZ Admin' })
  .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2h').sign(new TextEncoder().encode(secret))

const RUTAS = ['escritorio', 'pos', 'pedidos', 'ventas', 'cotizaciones', 'clientes', 'reservas', 'productos', 'productos/nuevo',
  'inventario', 'proveedores', 'caja', 'reportes', 'metricas', 'finanzas', 'devoluciones', 'catalogo-digital', 'pulso',
  'restaurante/mesas', 'restaurante/reportes', 'kds', 'analytics', 'tu-dia', 'usuarios', 'captura-etiquetas', 'ayuda']

/** Corre en la página: devuelve hallazgos. Los scrolls intencionales llevan data-scroll="ok". */
function detectar() {
  const vw = document.documentElement.clientWidth
  const vh = window.innerHeight
  const visible = el => {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0'
  }
  const desc = el => (el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : '') + ' "' + (el.innerText || el.getAttribute('aria-label') || el.placeholder || '').trim().slice(0, 28) + '"')
  // Una fila con scroll es intencional si es FilaScroll (data-scroll=ok) o si lleva degradado de borde (mask-image).
  const filaOk = a => { const cs = getComputedStyle(a); return a.dataset.scroll === 'ok' || (/(auto|scroll)/.test(cs.overflowX) && cs.maskImage !== 'none' && cs.maskImage !== '') }
  const enFilaIntencional = el => { for (let a = el; a && a !== document.body; a = a.parentElement) if (filaOk(a)) return true; return false }
  const out = { scrollH: document.documentElement.scrollWidth > vw + 1, chicos: [], cortadosBorde: [], truncados: [], scrollInterno: [], inputs16: [], modales: [] }
  const inter = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=tab],summary')].filter(visible)
  for (const el of inter) {
    if (el.matches('.skip-link, [data-scroll-ignore]')) continue // enlace de salto: oculto fuera de foco
    const enFila = enFilaIntencional(el) // fila con scroll intencional (FilaScroll o degradado): lo que asoma es esperado
    const r = el.getBoundingClientRect()
    const dentroDeLabel = el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio') && el.closest('label')
    if (!dentroDeLabel && (r.width < 43.5 || r.height < 43.5)) out.chicos.push(desc(el) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height))
    if (!enFila && (r.right > vw + 1 || r.left < -1)) out.cortadosBorde.push(desc(el) + ' right=' + Math.round(r.right))
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) && !['checkbox', 'radio', 'range', 'file', 'color'].includes(el.type) && parseFloat(getComputedStyle(el).fontSize) < 15.99) out.inputs16.push(desc(el) + ' ' + getComputedStyle(el).fontSize)
  }
  for (const el of document.querySelectorAll('button,[role=tab],[class*=chip],[class*=pill],[class*=badge]')) {
    if (!visible(el)) continue
    const cs = getComputedStyle(el)
    if (el.scrollWidth > el.clientWidth + 1 && (cs.overflow !== 'visible' || cs.textOverflow === 'ellipsis')) out.truncados.push(desc(el))
  }
  for (const el of document.querySelectorAll('*')) {
    if (el === document.body || el === document.documentElement) continue
    const cs = getComputedStyle(el)
    if (!/(auto|scroll)/.test(cs.overflowX) || !visible(el)) continue
    if (el.scrollWidth > el.clientWidth + 1 && !enFilaIntencional(el)) out.scrollInterno.push(desc(el) + ' sw=' + el.scrollWidth + ' cw=' + el.clientWidth)
  }
  for (const el of document.querySelectorAll('[role=dialog],[aria-modal=true]')) {
    if (visible(el) && el.getBoundingClientRect().height > vh + 1) out.modales.push(desc(el) + ' h=' + Math.round(el.getBoundingClientRect().height))
  }
  return out
}

const FILTRO = process.env.AUDIT_FILTRO ? new RegExp(process.env.AUDIT_FILTRO) : null
const ARCHIVO = path.join(OUT, FASE === 'antes' ? 'hallazgos.json' : `hallazgos-${FASE}.json`)
// Con AUDIT_FILTRO solo se re-miden las pantallas que coincidan y se mezclan con el JSON existente.
const hallazgos = FILTRO && fs.existsSync(ARCHIVO) ? JSON.parse(fs.readFileSync(ARCHIVO, 'utf8')) : {}
const browser = await chromium.launch({ args: ['--no-sandbox'] })
for (const [w, h] of VIEWS) {
  const clave = `${w}x${h}`
  hallazgos[clave] ??= {}
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 640, hasTouch: w < 640, deviceScaleFactor: 1 })
  await ctx.addCookies([{ name: 'activopos_session', value: token, url: BASE }])
  const dir = path.join(OUT, FASE, clave)
  fs.mkdirSync(dir, { recursive: true })
  const pagina = await ctx.newPage()
  const medir = async (nombre, url, accion) => {
    if (FILTRO && !FILTRO.test(nombre)) return
    try {
      const res = await pagina.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 90000 })
      await pagina.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
      if (accion) await accion()
      await pagina.waitForTimeout(accion ? 500 : Number(process.env.AUDIT_ESPERA ?? 2500))
      await pagina.screenshot({ path: path.join(dir, nombre + '.png'), fullPage: false })
      hallazgos[clave][nombre] = { status: res?.status() ?? 0, ...(await pagina.evaluate(detectar)) }
    } catch (e) {
      hallazgos[clave][nombre] = { error: String(e).slice(0, 160) }
    }
  }
  for (const r of RUTAS) await medir(r.replace(/\//g, '_'), '/' + r)
  await pagina.goto(BASE + '/configuracion', { waitUntil: 'networkidle' }).catch(() => {})
  const tabs = await pagina.evaluate(() => [...new Set([...document.querySelectorAll('[data-tab]')].map(e => e.getAttribute('data-tab')))])
  await medir('config_menu', '/configuracion')
  for (const t of tabs) {
    await medir('config_' + t, '/configuracion', async () => { await pagina.waitForTimeout(1500); await pagina.locator(`[data-tab="${t}"]`).first().click({ timeout: 5000 }); await pagina.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); await pagina.waitForTimeout(2000) })
  }
  await ctx.close()
}
await browser.close()
fs.mkdirSync(OUT, { recursive: true })
fs.writeFileSync(ARCHIVO, JSON.stringify(hallazgos, null, 1))
const filas = []
for (const [v, pantallas] of Object.entries(hallazgos)) {
  for (const [n, r] of Object.entries(pantallas)) {
    filas.push(r.error ? `${v} | ${n} | ERROR ${r.error}`
      : `${v} | ${n} | st=${r.status} | scrollH=${r.scrollH ? 1 : 0} | <44=${r.chicos.length} | borde=${r.cortadosBorde.length} | trunc=${r.truncados.length} | scrollInt=${r.scrollInterno.length} | in<16=${r.inputs16.length} | modal=${r.modales.length}`)
  }
}
fs.writeFileSync(path.join(OUT, `resumen-${FASE}.txt`), filas.join('\n'))
console.log(filas.join('\n'))
