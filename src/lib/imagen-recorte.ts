/**
 * ¿La foto viene recortada (PNG/WebP con fondo transparente)? Mira las 4 esquinas en un lienzo chico: si al menos 3 son
 * transparentes, es un recorte. Solo navegador. Las fotos salen del mismo dominio (/uploads, /storage), así que el lienzo no
 * queda "contaminado"; con una imagen de otro origen getImageData lanza y la respuesta es false (tratamiento de siempre).
 * Lo usan la Carta (RuedaPlato) y el catálogo estándar 360 (FotoProducto): una sola detección para los dos.
 */

/** Lado del lienzo de muestra: basta para leer las 4 esquinas sin costo. */
const MUESTRA = 24
/** Una esquina con alfa por debajo de esto cuenta como transparente. */
const ALFA_TRANSPARENTE = 16

export function esRecorte(img: HTMLImageElement): boolean {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = MUESTRA
    canvas.height = MUESTRA
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return false
    ctx.drawImage(img, 0, 0, MUESTRA, MUESTRA)
    const esquinas: ReadonlyArray<readonly [number, number]> = [[0, 0], [MUESTRA - 1, 0], [0, MUESTRA - 1], [MUESTRA - 1, MUESTRA - 1]]
    return esquinas.filter(([x, y]) => ctx.getImageData(x, y, 1, 1).data[3] < ALFA_TRANSPARENTE).length >= 3
  } catch {
    return false
  }
}
