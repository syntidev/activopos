// Logo del negocio -> imagen monocroma raster para ESC/POS (GS v 0).
// Solo navegador (usa <canvas>). Nunca lanza: sin logo legible, el ticket sale sin él.

import type { RasterImage } from '@/lib/printing/escpos'

const MAX_HEIGHT = 160
const BLACK_BELOW = 128   // luminancia (0-255) bajo la cual el punto se imprime (con difusión de error)

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload  = () => resolve(img)
    img.onerror = () => reject(new Error('logo no legible'))
    img.src = url
  })
}

/** `maxWidth` en puntos: 384 en 58mm, 576 en 80mm (ancho imprimible típico). */
export async function loadLogoRaster(url: string, maxWidth: number): Promise<RasterImage | null> {
  try {
    const img = await loadImage(url)
    const scale  = Math.min(1, maxWidth / img.naturalWidth, MAX_HEIGHT / img.naturalHeight)
    const width  = Math.max(8, Math.floor((img.naturalWidth * scale) / 8) * 8)
    const height = Math.max(1, Math.round(img.naturalHeight * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(img, 0, 0, width, height)
    const { data } = ctx.getImageData(0, 0, width, height)

    // Difusión de error (Floyd–Steinberg): los grises del logo salen como trama en vez de desaparecer con un
    // umbral fijo (el logo de Café ConBike salía a medias en la térmica).
    const lum = new Float32Array(width * height)
    for (let p = 0; p < width * height; p++) lum[p] = 0.299 * data[p * 4] + 0.587 * data[p * 4 + 1] + 0.114 * data[p * 4 + 2]
    const wBytes = width / 8
    const bytes  = new Uint8Array(wBytes * height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p   = y * width + x
        const old = lum[p]
        const ink = old < BLACK_BELOW
        if (ink) bytes[y * wBytes + (x >> 3)] |= 0x80 >> (x & 7)
        const err = old - (ink ? 0 : 255)
        if (x + 1 < width)                   lum[p + 1]         += err * 7 / 16
        if (y + 1 < height && x > 0)         lum[p + width - 1] += err * 3 / 16
        if (y + 1 < height)                  lum[p + width]     += err * 5 / 16
        if (y + 1 < height && x + 1 < width) lum[p + width + 1] += err * 1 / 16
      }
    }
    return { width, height, bytes }
  } catch {
    return null
  }
}
