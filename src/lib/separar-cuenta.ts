// Separar cuenta del Modo Caja: reparto de líneas entre la cuenta que queda y la que sale, y traslado de lo marchado.
// Funciones puras (sin DB): las usa POST /api/pos/cuentas/[id]/separar y se prueban sin servidor.

import type { Marchado } from '@/types/comanda'

/** Tolerancia de cantidades: la suma de lo que queda + lo que sale debe dar el original con este margen. */
export const TOLERANCIA = 0.0005

export const ACCION_SEPARADA = 'pos_cuenta_separada'

const r2 = (n: number): number => Math.round(n * 100) / 100
const r3 = (n: number): number => Math.round(n * 1000) / 1000

export class SepararError extends Error {
  constructor(public readonly status: number, message: string) { super(message) }
}

export interface ItemCuenta {
  id:                 number
  product_name:       string
  sale_mode:          string
  quantity:           number
  price_per_unit_usd: number
  discount_usd:       number
}

/** Cómo queda una línea tocada: cantidad y descuento de cada lado (el precio por unidad NO cambia). */
export interface Corte {
  id:          number
  queda:       number
  sale:        number
  desc_queda:  number
  desc_sale:   number
}

export const subtotalLinea = (cantidad: number, precio: number, descuento: number): number => r2(Math.max(0, cantidad * precio - descuento))

/**
 * Reparte las líneas pedidas. Reglas: cada ítem una vez, de esta cuenta, cantidad > 0 con hasta 3 decimales, nunca más de lo
 * que hay; en unidades se mueven enteras; lo que queda por debajo de la tolerancia se borra (sale completa). El descuento de la
 * línea se reparte en proporción. Si no queda nada en la cuenta, es mover la cuenta entera: eso no es separar.
 */
export function repartir(items: readonly ItemCuenta[], lineas: ReadonlyArray<{ item_id: number; quantity: number }>): Corte[] {
  const porId = new Map(items.map(i => [i.id, i]))
  const vistos = new Set<number>()
  const cortes: Corte[] = []
  for (const l of lineas) {
    if (vistos.has(l.item_id)) throw new SepararError(422, 'Una línea viene repetida')
    vistos.add(l.item_id)
    const item = porId.get(l.item_id)
    if (!item) throw new SepararError(422, 'Una línea no pertenece a esta cuenta')
    if (!(l.quantity > 0)) throw new SepararError(422, 'La cantidad que sale debe ser mayor que cero')
    if (r3(l.quantity) !== l.quantity) throw new SepararError(422, 'Máximo 3 decimales en la cantidad')
    if (l.quantity > item.quantity + TOLERANCIA) throw new SepararError(422, `«${item.product_name}»: solo hay ${item.quantity} en la cuenta`)
    if (item.sale_mode !== 'weight' && Math.abs(l.quantity - Math.round(l.quantity)) > TOLERANCIA) {
      throw new SepararError(422, `«${item.product_name}» se vende por unidad: se mueven unidades enteras`)
    }
    let queda = r3(item.quantity - l.quantity)
    let sale = l.quantity
    if (queda < TOLERANCIA) { queda = 0; sale = item.quantity }
    const desc_sale = queda === 0 ? item.discount_usd : r2(item.discount_usd * sale / item.quantity)
    cortes.push({ id: item.id, queda, sale, desc_queda: r2(item.discount_usd - desc_sale), desc_sale })
  }
  if (cortes.length === 0) throw new SepararError(422, 'Elige al menos una línea que salga')
  const quedaAlgo = items.some(i => {
    const c = cortes.find(x => x.id === i.id)
    return !c || c.queda > 0
  })
  if (!quedaAlgo) throw new SepararError(422, 'Si sale todo, no es separar: usa Mover / renombrar')
  return cortes
}

/**
 * Lo marchado viaja con la cantidad: la cuenta que queda conserva lo marchado hasta su nueva cantidad y el resto pasa a la
 * cuenta destino. Así lo que sale ya marchado no se vuelve a marchar y la vieja no imprime ANULADO por la separación.
 * `movidas`: por clave de línea (producto + variante), cuánto había y cuánto sale.
 */
export function moverMarchado(
  origen: Marchado, destino: Marchado, movidas: ReadonlyArray<{ clave: string; original: number; sale: number }>,
): { origen: Marchado; destino: Marchado; cambio: boolean } {
  const o: Marchado = { ...origen }
  const d: Marchado = { ...destino }
  let cambio = false
  const porClave = new Map<string, { original: number; sale: number }>()
  for (const m of movidas) {
    const a = porClave.get(m.clave) ?? { original: 0, sale: 0 }
    porClave.set(m.clave, { original: a.original + m.original, sale: a.sale + m.sale })
  }
  porClave.forEach(({ original, sale }, clave) => {
    const previo = o[clave]
    if (!previo) return
    const conserva = Math.min(previo.q, r3(original - sale))
    const pasa = r3(previo.q - conserva)
    if (pasa <= 0) return
    cambio = true
    if (conserva > TOLERANCIA) o[clave] = { ...previo, q: r3(conserva) }
    else delete o[clave]
    d[clave] = { ...previo, q: r3((d[clave]?.q ?? 0) + pasa) }
  })
  return { origen: o, destino: d, cambio }
}
