/**
 * Dónde cabe el aviso del asistente (arriba a la derecha) sin tapar nada protegido.
 * Protegido = las barras de arriba, los toasts y lo que el equipo toca para cobrar o marchar: Marchar, Cobrar, Pedir la
 * cuenta, Enviar a cocina, el buscador y el total. Se prueba la esquina superior derecha y, si choca, justo debajo de lo que choca, hasta el
 * borde inferior. null = no cabe sin tapar nada (el aviso se queda en píldora).
 */

/** Selectores de lo que el aviso nunca tapa. Una pantalla nueva marca lo suyo con `data-aviso-protegido`. */
const PROTEGIDOS = [
  '[role="banner"]',
  '[data-aviso-barra]',
  '[data-aviso-protegido]',
  'input[type="search"]',
  '[data-testid="caja-buscar"]',
  '[data-testid="mesero-marchar"]',
  '[data-testid="mesero-pedir-cuenta"]',
  '[data-testid="mesero-total"]',
  '[data-testid="cuenta-marchar"]',
  '[data-testid="cuenta-cobrar"]',
  '[data-testid="cuenta-total"]',
  '[data-testid="enviar-cocina"]',
  '[data-testid="pos-cart-bar"]',
  // Los avisos del sistema (toasts) también van arriba a la derecha: el asistente se pone debajo, nunca encima ni detrás.
  '[role="region"][aria-label="Notificaciones"] [role="alert"]',
].join(',')
/** Dos lugares a menos de esto de altura cuentan como iguales: gana el más a la derecha. */
const EMPATE = 24
/** Botones de acción reconocidos por su texto (cubre pantallas que no tienen test id). */
const ACCION = /^(cobrar|procesar pago|marchar|pedir la cuenta|enviar a cocina)/i

const margen = (): number => {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--antonio-margen'))
  return Number.isFinite(v) ? v : 12
}

interface Caja { left: number; right: number; top: number; bottom: number }

function protegidos(ignorar: (Element | null)[]): Caja[] {
  const els = new Set<Element>(document.querySelectorAll(PROTEGIDOS))
  document.querySelectorAll('button').forEach(b => { if (ACCION.test((b.textContent ?? '').trim())) els.add(b) })
  const cajas: Caja[] = []
  els.forEach(el => {
    if (ignorar.some(i => i && (i === el || i.contains(el)))) return
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0 || r.bottom <= 0 || r.top >= window.innerHeight) return
    cajas.push(r)
  })
  return cajas
}

/** Primer lugar libre bajando desde arriba en la columna [left, right]; null = no cabe en esa columna. */
function bajar(cajas: Caja[], left: number, right: number, alto: number, m: number): number | null {
  const enColumna = cajas.filter(c => c.left < right && c.right > left)
  let top = m
  for (let i = 0; i <= enColumna.length; i++) {
    if (top + alto > window.innerHeight - m) return null
    const choques = enColumna.filter(c => c.top < top + alto && c.bottom > top)
    if (choques.length === 0) return Math.round(top)
    top = Math.max(...choques.map(c => c.bottom)) + m
  }
  return null
}

export interface LugarAviso { top: number; right: number }

/**
 * Pegado al borde derecho y lo más arriba posible. Si ahí estorba algo (p. ej. Marchar arriba de la columna de la cuenta),
 * se prueba también a la izquierda de cada cosa protegida y gana el lugar más alto; a igual altura (±24 px), el más a la
 * derecha. `right` = distancia al borde derecho de la pantalla. null = no hay dónde sin tapar nada.
 */
export function ubicarAviso({ ancho, alto, ignorar }: { ancho: number; alto: number; ignorar: (Element | null)[] }): LugarAviso | null {
  const m = margen()
  const vw = window.innerWidth
  const cajas = protegidos(ignorar)
  const bordes = [vw - m, ...cajas.map(c => c.left - m).filter(b => b < vw - m).sort((x, y) => y - x)]
  let mejor: LugarAviso | null = null
  for (const borde of bordes) {
    if (borde - ancho < m) break
    const top = bajar(cajas, borde - ancho, borde, alto, m)
    if (top !== null && (mejor === null || top < mejor.top - EMPATE)) mejor = { top, right: Math.round(vw - borde) }
  }
  return mejor
}
