// Auditoría móvil de la Carta (plantilla "carta") con detector propio. Público: no necesita sesión.
// Uso: node scripts/audit-carta-movil.mjs <fase: antes|despues> [baseUrl]   — requiere scripts/seed-carta-demo.ts aplicado (slug zzb-pruebas, negocio ZZ 217).
// Salida: .doc/capturas/carta-movil/<fase>/<WxH>/<pantalla>.png + resultados-<fase>.json
import { chromium } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const FASE = process.argv[2] ?? 'despues'
const BASE = process.argv[3] ?? 'http://localhost:3109'
const SLUG = process.env.CARTA_SLUG ?? 'zzb-pruebas'
const RAIZ = `${BASE}/catalogo-carta/${SLUG}`
const OUT = path.resolve('.doc/capturas/carta-movil')
const VIEWS = [[390, 844], [360, 740]]
const FILTRO = process.env.AUDIT_FILTRO ? new RegExp(process.env.AUDIT_FILTRO) : null

/** Corre en el navegador. Hueco = espacio vertical vacío > 120 px entre dos bloques consecutivos de contenido. */
function detectar() {
  const vw = innerWidth
  const visible = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[aria-hidden="true"]') }
  const nom = el => (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 34)
  const out = { scrollH: document.documentElement.scrollWidth > vw + 1 ? document.documentElement.scrollWidth - vw : 0, chicos: [], textoChico: [], inputs16: [], rotas: [], huecos: [], enlaces: 0, botones: 0 }
  for (const el of document.querySelectorAll('a[href], button, input, select, textarea, summary, [role="tab"], [role="menuitem"]')) {
    if (!visible(el)) continue
    if (el.matches('a[href]')) out.enlaces++; else if (el.matches('button')) out.botones++
    const r = el.getBoundingClientRect()
    if (el.matches('[class*="skip"]')) continue
    // Un enlace dentro de texto corrido (título, párrafo, pie) no se mide por su caja de texto.
    const enLinea = el.matches('a') && el.closest('h3, p, li, footer') && getComputedStyle(el).display === 'inline'
    if (!enLinea && (r.height < 43.5 || r.width < 43.5) && !el.matches('input[type="hidden"]')) out.chicos.push(nom(el) + ' ' + Math.round(r.width) + '×' + Math.round(r.height))
    if (el.matches('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea') && parseFloat(getComputedStyle(el).fontSize) < 15.99) out.inputs16.push(nom(el) + ' ' + getComputedStyle(el).fontSize)
  }
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n; (n = w.nextNode());) {
    const t = n.textContent.trim(); if (!t) continue
    const p = n.parentElement; if (!p || !visible(p) || p.closest('script, style, noscript')) continue
    const fs = parseFloat(getComputedStyle(p).fontSize)
    if (fs < 11.99) out.textoChico.push(t.slice(0, 28) + ' ' + fs + 'px')
  }
  for (const img of document.images) { if (visible(img) && (!img.complete || img.naturalWidth === 0) && img.loading !== 'lazy') out.rotas.push((img.currentSrc || img.src).slice(-60)) }
  // Huecos entre hermanos consecutivos dentro de main, y vacío al final de cada sección.
  const hermanos = [...document.querySelectorAll('main > *, main section > *, main [class*="items"] > *')].filter(visible)
  for (let i = 1; i < hermanos.length; i++) {
    const a = hermanos[i - 1].getBoundingClientRect(), b = hermanos[i].getBoundingClientRect()
    if (hermanos[i - 1].contains(hermanos[i]) || hermanos[i].contains(hermanos[i - 1])) continue
    if (b.top - a.bottom > 120 && b.top > a.top) out.huecos.push(Math.round(b.top - a.bottom) + 'px antes de ' + nom(hermanos[i]))
  }
  for (const s of document.querySelectorAll('main section')) {
    const r = s.getBoundingClientRect(); const ult = [...s.children].filter(visible).pop()
    if (ult && r.bottom - ult.getBoundingClientRect().bottom > 120) out.huecos.push(Math.round(r.bottom - ult.getBoundingClientRect().bottom) + 'px al final de ' + nom(s.querySelector('h2') ?? s))
  }
  // Bloque vacío: más de 120 px de alto sin texto, imagen ni control dentro (p. ej. banda de ambiente con la foto rota).
  for (const el of document.querySelectorAll('main > *')) {
    const r = el.getBoundingClientRect()
    if (visible(el) && r.height > 120 && !el.textContent.trim() && !el.querySelector('input, button, a, svg') && ![...el.querySelectorAll('img')].some(i => i.complete && i.naturalWidth > 0) && getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)') out.huecos.push(Math.round(r.height) + 'px bloque vacío ' + (el.getAttribute('data-testid') || el.className.toString().slice(0, 20)))
  }
  out.domEnlaces = document.querySelectorAll('a[href]').length; out.domBotones = document.querySelectorAll('button').length
  out.altoPagina = document.documentElement.scrollHeight
  return out
}

const hallazgos = r => (r.scrollH ? 1 : 0) + r.chicos.length + r.textoChico.length + r.inputs16.length + r.rotas.length + r.huecos.length

async function agregar3(p) {
  const btns = p.locator('[data-testid="carta-plato-agregar"]')
  await btns.first().waitFor({ timeout: 30000 })
  for (let i = 0; i < 3; i++) { await btns.nth(i).click(); await p.waitForTimeout(250) }
}

/** Pantallas: ruta y acción previa opcional. Todo en el negocio ZZ 217. */
const PANTALLAS = [
  { n: '01_portada', ruta: '' },
  { n: '02_lista_scroll', ruta: '', accion: async p => { await p.evaluate(() => window.scrollTo(0, 1800)); await p.waitForTimeout(600) } },
  { n: '03_menu_categorias', ruta: '', accion: async p => { await p.evaluate(() => window.scrollTo(0, 900)); await p.waitForTimeout(500); await p.click('[data-testid="carta-menu-btn"]'); await p.waitForTimeout(300) } },
  { n: '04_buscador', ruta: '', accion: async p => { await p.click('[data-testid="carta-buscar-btn"]'); await p.fill('[data-testid="carta-buscador"]', 'pollo'); await p.waitForTimeout(500) } },
  { n: '05_info_local', ruta: '', accion: async p => { await p.click('[data-testid="carta-info-btn"]'); await p.waitForTimeout(500) } },
  { n: '06_ficha_simple', ruta: '', accion: async p => { await p.locator('[data-testid="carta-plato-nombre"]').first().click(); await p.waitForURL(/\/p\/\d+/); await p.waitForTimeout(800) } },
  { n: '07_ficha_tamanos', ruta: '', accion: async p => { await p.locator('[data-testid="carta-plato"]', { hasText: 'tamaños' }).first().locator('[data-testid="carta-plato-nombre"]').click(); await p.waitForURL(/\/p\/\d+/); await p.waitForTimeout(800) } },
  { n: '08_carrito', ruta: '', accion: async p => { await agregar3(p); await p.click('[data-testid="carta-barra-pedido"]'); await p.waitForTimeout(600) } },
  { n: '09_legal_privacidad', ruta: '/privacidad' },
  { n: '10_legal_terminos', ruta: '/terminos' },
]

const browser = await chromium.launch({ args: ['--no-sandbox'] })
const resultados = {}
for (const [w, h] of VIEWS) {
  const dir = path.join(OUT, FASE, `${w}x${h}`); fs.mkdirSync(dir, { recursive: true })
  for (const s of PANTALLAS) {
    if (FILTRO && !FILTRO.test(s.n)) continue
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
    const p = await ctx.newPage()
    const clave = `${w}x${h}/${s.n}`
    try {
      await p.goto(RAIZ + s.ruta, { waitUntil: 'load', timeout: 90000 })
      await p.waitForTimeout(Number(process.env.AUDIT_ESPERA ?? 2000))
      if (s.accion) await s.accion(p)
      const r = await p.evaluate(detectar)
      r.hallazgos = hallazgos(r)
      resultados[clave] = r
      await p.screenshot({ path: path.join(dir, s.n + '.png') })
      if (/^0[12]_/.test(s.n)) await p.screenshot({ path: path.join(dir, s.n + '_pagina.png'), fullPage: true }).catch(() => {})
      console.log(clave.padEnd(34), 'H=' + r.hallazgos, 'scrollH=' + r.scrollH, 'chicos=' + r.chicos.length, 'txt<12=' + r.textoChico.length, 'in<16=' + r.inputs16.length, 'rotas=' + r.rotas.length, 'huecos=' + r.huecos.length, 'a/b=' + r.enlaces + '/' + r.botones, 'alto=' + r.altoPagina)
    } catch (e) { resultados[clave] = { error: String(e).slice(0, 200) }; console.log(clave, 'ERROR', String(e).slice(0, 120)) }
    await ctx.close()
  }
}
fs.writeFileSync(path.join(OUT, `resultados-${FASE}.json`), JSON.stringify(resultados, null, 1))
await browser.close()
