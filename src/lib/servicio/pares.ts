import { FRANJAS } from './momentos'
import type { Franja } from './momentos'

/**
 * Venta sugerida "Combina con…": pares REALES de productos que salen juntos en el mismo ticket (co-ocurrencia / reglas de
 * asociación). Puro y sin red: recibe las cestas (ticket → productos distintos, con su franja horaria) y devuelve, por
 * franja y para todo el día, los consecuentes de cada producto.
 *
 * Para un par A → B (quien pide A también lleva B), sobre N tickets:
 *   soporte   = tickets con A y B (número absoluto)
 *   confianza = soporte / tickets con A
 *   lift      = confianza / (tickets con B / N)   → > 1: B sale MÁS con A que en general (no es solo "lo que más se vende")
 * Solo pasan los pares con soporte ≥ mínimo, confianza ≥ mínimo y lift > 1. Nada inventado: sin datos no hay pares.
 */

export interface Cesta { franja: Franja; productos: number[] }

export interface Par {
  /** Producto sugerido (B). */
  id:        number
  /** Tickets donde A y B salieron juntos. */
  soporte:   number
  /** 0-1: de los tickets con A, cuántos llevaron B. */
  confianza: number
  lift:      number
}

/** Antecedente (id de A como texto) → sus mejores pares, de mejor a peor. */
export type ParesPorProducto = Record<string, Par[]>

/** Por franja y "todo" (todo el día: respaldo cuando la franja no tiene datos de ese producto). */
export type ParesPorFranja = Record<Franja | 'todo', ParesPorProducto>

export interface Umbrales { soporteMin: number; confianzaMin: number }

/** Consecuentes que se guardan por producto (el motor ofrece 1; el resto cubre si el primero ya está en la cuenta). */
export const PARES_POR_PRODUCTO = 3
/** Tope de productos por cesta: un ticket enorme (pedido mayorista) no debe pesar como cien mesas. */
const CESTA_MAX = 25

const r3 = (x: number): number => Math.round(x * 1000) / 1000

function paresDe(cestas: Cesta[], u: Umbrales): ParesPorProducto {
  const n = cestas.length
  if (n === 0) return {}
  const solo = new Map<number, number>()
  const juntos = new Map<number, Map<number, number>>()
  for (const c of cestas) {
    const ps = Array.from(new Set(c.productos))
    if (ps.length > CESTA_MAX) continue
    for (const a of ps) {
      solo.set(a, (solo.get(a) ?? 0) + 1)
      if (ps.length < 2) continue
      let m = juntos.get(a)
      if (!m) juntos.set(a, (m = new Map()))
      for (const b of ps) if (b !== a) m.set(b, (m.get(b) ?? 0) + 1)
    }
  }
  const out: ParesPorProducto = {}
  juntos.forEach((m, a) => {
    const conA = solo.get(a) ?? 0
    const lista: Par[] = []
    m.forEach((soporte, b) => {
      if (soporte < u.soporteMin) return
      const confianza = soporte / conA
      const lift = confianza / ((solo.get(b) ?? 0) / n)
      if (confianza * 100 < u.confianzaMin || !(lift > 1)) return
      lista.push({ id: b, soporte, confianza: r3(confianza), lift: r3(lift) })
    })
    if (lista.length === 0) return
    lista.sort((x, y) => y.confianza - x.confianza || y.lift - x.lift || y.soporte - x.soporte || x.id - y.id)
    out[String(a)] = lista.slice(0, PARES_POR_PRODUCTO)
  })
  return out
}

/** Pares por franja y de todo el día. */
export function calcularPares(cestas: Cesta[], u: Umbrales): ParesPorFranja {
  const res = { todo: paresDe(cestas, u) } as ParesPorFranja
  for (const f of FRANJAS) res[f] = paresDe(cestas.filter(c => c.franja === f), u)
  return res
}

/**
 * El mejor par para una cuenta: de todos sus productos, el consecuente de mayor confianza que NO está ya en la cuenta y que
 * se puede ofrecer (`ofrecible`: hay stock, disponible, sin variantes). Primero la franja actual; si en ella no hay ningún
 * par ofrecible para la cuenta, todo el día.
 */
export function mejorPar(
  pares: ParesPorFranja, franja: Franja, enCuenta: number[], ofrecible: (id: number) => boolean,
): { origen: number; par: Par } | null {
  const ya = new Set(enCuenta)
  for (const fuente of [pares[franja], pares.todo]) {
    let mejor: { origen: number; par: Par } | null = null
    for (const a of Array.from(ya)) {
      for (const p of fuente?.[String(a)] ?? []) {
        if (ya.has(p.id) || !ofrecible(p.id)) continue
        if (!mejor || p.confianza > mejor.par.confianza || (p.confianza === mejor.par.confianza && p.lift > mejor.par.lift)) mejor = { origen: a, par: p }
        break
      }
    }
    if (mejor) return mejor
  }
  return null
}
