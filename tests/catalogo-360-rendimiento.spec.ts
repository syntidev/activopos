import fs from 'fs'
import path from 'path'
import { test, expect, type Browser } from '@playwright/test'
import { BASE, HOME, productId, sembrar } from './helpers/catalogo-360'

/**
 * LCP y CLS de la portada del catálogo 360 (mediana de 3, 390 px, CPU ×4, red 1,6 Mbps / 150 ms) — mismas condiciones del
 * informe F0. Medir contra un BUILD de producción (next start), no contra `next dev`.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3002 npx playwright test tests/catalogo-360-rendimiento.spec.ts
 */
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })

interface Medida { lcp: number; cls: number; elemento: string; bytesImg: number }

async function medir(browser: Browser, url: string = HOME): Promise<Medida> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  let bytesImg = 0
  page.on('response', async r => { if (r.request().resourceType() === 'image') bytesImg += Number(r.headers()['content-length'] ?? 0) })
  await page.addInitScript(() => {
    const w = window as unknown as { __lcp: number; __lcpEl: string; __cls: number }
    w.__lcp = 0; w.__cls = 0; w.__lcpEl = ''
    new PerformanceObserver(l => {
      for (const e of l.getEntries() as Array<PerformanceEntry & { element?: Element }>) {
        w.__lcp = e.startTime
        w.__lcpEl = e.element ? `${e.element.tagName.toLowerCase()}${e.element.getAttribute('alt') ? `[alt=${e.element.getAttribute('alt')}]` : ''}` : ''
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true })
    new PerformanceObserver(l => {
      for (const e of l.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) if (!e.hadRecentInput) w.__cls += e.value
    }).observe({ type: 'layout-shift', buffered: true })
  })
  await page.goto(url, { waitUntil: 'networkidle', timeout: 120_000 })
  await page.waitForTimeout(1500)
  const m = await page.evaluate(() => {
    const w = window as unknown as { __lcp: number; __lcpEl: string; __cls: number }
    return { lcp: w.__lcp, cls: w.__cls, elemento: w.__lcpEl }
  })
  await ctx.close()
  return { ...m, bytesImg }
}

test('portada 360: LCP ≤ 2,5 s y CLS ≤ 0,05 (mediana de 3)', async ({ browser }) => {
  test.setTimeout(300_000)
  await sembrar()
  // Calienta el servidor (primera petición compila/abre conexiones) — no cuenta.
  await medir(browser)
  const medidas: Medida[] = []
  for (let i = 0; i < 3; i++) medidas.push(await medir(browser))
  const med = (k: 'lcp' | 'cls'): number => [...medidas.map(x => x[k])].sort((a, b) => a - b)[1]
  const lcp = med('lcp'); const cls = med('cls')
  const linea = `LCP ${(lcp / 1000).toFixed(2)} s · CLS ${cls.toFixed(3)} · elemento ${medidas[1].elemento} · corridas ${medidas.map(x => (x.lcp / 1000).toFixed(2)).join(' / ')} s`
  console.log(linea)
  const out = path.join(__dirname, '..', '.doc', 'generico-360', 'v2')
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, 'rendimiento.txt'), `${new Date().toISOString()}\n390 px, CPU x4, 1,6 Mbps / 150 ms, next start local\n${linea}\n`)
  expect(lcp).toBeLessThanOrEqual(2500)
  expect(cls).toBeLessThanOrEqual(0.05)
})

test('ficha 360 (con foto, galería de 3): LCP ≤ 2,5 s y CLS ≤ 0,05 (mediana de 3)', async ({ browser }) => {
  test.setTimeout(300_000)
  const bid = await sembrar()
  const url = `${HOME}/p/${productId(bid, 'ZZG Queso Blanco Duro')}`
  await medir(browser, url)
  const medidas: Medida[] = []
  for (let i = 0; i < 3; i++) medidas.push(await medir(browser, url))
  const med = (k: 'lcp' | 'cls'): number => [...medidas.map(x => x[k])].sort((a, b) => a - b)[1]
  const lcp = med('lcp'); const cls = med('cls')
  const linea = `FICHA LCP ${(lcp / 1000).toFixed(2)} s · CLS ${cls.toFixed(3)} · elemento ${medidas[1].elemento} · img ${Math.round(medidas[1].bytesImg / 1024)} KB · corridas ${medidas.map(x => (x.lcp / 1000).toFixed(2)).join(' / ')} s`
  console.log(linea)
  const out = path.join(__dirname, '..', '.doc', 'generico-360', 'v2-f2')
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, 'rendimiento-ficha.txt'), `${new Date().toISOString()}\n390 px, CPU x4, 1,6 Mbps / 150 ms, next start local\n${linea}\n`)
  expect(lcp).toBeLessThanOrEqual(2500)
  expect(cls).toBeLessThanOrEqual(0.05)
})
