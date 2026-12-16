// LCP, CLS y peso transferido de la portada del catálogo 360 a 390 px (CPU ×4, 1,6 Mbps / 150 ms, sin caché, mediana de 3).
// Mismas condiciones que F0–F3. Solo negocios ZZ. Uso: node scripts/medir-360-f4.mjs <baseURL> <slug> [<slug>…]
import { chromium } from 'playwright'

const [base, ...slugs] = process.argv.slice(2)
const browser = await chromium.launch()

async function medir(url) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  let bytes = 0
  cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength })
  await page.addInitScript(() => {
    window.__lcp = 0; window.__cls = 0
    new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lcp = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true })
    new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value }).observe({ type: 'layout-shift', buffered: true })
  })
  await page.goto(url, { waitUntil: 'networkidle', timeout: 120_000 })
  await page.waitForTimeout(1500)
  const m = await page.evaluate(() => ({ lcp: window.__lcp, cls: window.__cls }))
  await ctx.close()
  return { ...m, kb: bytes / 1024 }
}

for (const slug of slugs) {
  const url = `${base}/catalogo/${slug}`
  await medir(url) // calentar
  const r = []
  for (let i = 0; i < 3; i++) r.push(await medir(url))
  const med = k => r.map(x => x[k]).sort((a, b) => a - b)[1]
  console.log(`${slug}\tLCP ${Math.round(med('lcp'))} ms\tCLS ${med('cls').toFixed(3)}\tpeso ${Math.round(med('kb'))} KB\t(${r.map(x => Math.round(x.lcp)).join(' / ')})`)
}
await browser.close()
