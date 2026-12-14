// Rendimiento móvil de la Carta: LCP y CLS con Slow 4G + CPU x4 (Chromium vía CDP) y JS transferido de la ruta.
// Uso: node scripts/perf-carta-movil.mjs [baseUrl]   — contra un `next start` (build de producción), no contra `next dev`.
import { chromium } from '@playwright/test'

const BASE = process.argv[2] ?? 'http://localhost:3110'
const SLUG = process.env.CARTA_SLUG ?? 'zzb-pruebas'
const URL_CARTA = `${BASE}/catalogo-carta/${SLUG}`
const CORRIDAS = 3
const SLOW_4G = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 }

const browser = await chromium.launch({ args: ['--no-sandbox'] })
const filas = []
for (let i = 0; i < CORRIDAS; i++) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  const p = await ctx.newPage()
  const cdp = await ctx.newCDPSession(p)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', SLOW_4G)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  let jsBytes = 0, jsArchivos = 0
  p.on('response', async r => { if (/\.js(\?|$)/.test(r.url())) { try { jsBytes += (await r.body()).length; jsArchivos++ } catch { /* sin cuerpo */ } } })
  await p.addInitScript(() => {
    window.__m = { lcp: 0, cls: 0 }
    new PerformanceObserver(l => { for (const e of l.getEntries()) window.__m.lcp = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true })
    new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__m.cls += e.value }).observe({ type: 'layout-shift', buffered: true })
  })
  await p.goto(URL_CARTA, { waitUntil: 'load', timeout: 120000 })
  await p.waitForTimeout(4000)
  await p.evaluate(() => window.scrollTo(0, 2500)); await p.waitForTimeout(1500)
  await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(800)
  const m = await p.evaluate(() => window.__m)
  filas.push({ lcpMs: Math.round(m.lcp), cls: Math.round(m.cls * 1000) / 1000, jsKB: Math.round(jsBytes / 1024), jsArchivos })
  await ctx.close()
}
console.table(filas)
const med = k => filas.map(f => f[k]).sort((a, b) => a - b)[Math.floor(filas.length / 2)]
console.log('MEDIANA', JSON.stringify({ lcpMs: med('lcpMs'), cls: med('cls'), jsKB: med('jsKB'), jsArchivos: med('jsArchivos') }))
await browser.close()
