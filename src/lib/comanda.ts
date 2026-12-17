// Comanda de cocina del Modo Caja: qué se marcha y qué se anula. Funciones puras (servidor y navegador).
//
// Reglas (Carlos, 2026-12-15):
// - Solo van a cocina las líneas cuyo producto está en una categoría con requires_preparation = true. Un "Extra"
//   (huevo, queso…) va con su plato: si el plato se prepara, sus extras salen bajo él aunque su categoría no se prepare.
// - Solo lo NUEVO desde la última comanda de esa cuenta. Lo que baja o se quita después de marchado sale en ANULADO.

import { agruparExtras, esExtra } from '@/lib/pos-modo-cuentas'
import type { ComandaAnulada, ComandaGrupo, ComandaLineaEntrada, Marchado, ResultadoMarcha } from '@/types/comanda'

export const ACCION_COMANDA = 'pos_comanda_marchada'
export const ACCION_CUENTA = 'pos_cuenta_impresa'
/** Lo marchado cambió sin imprimir nada (Separar cuenta lo trasladó entre cuentas). No cuenta como marcha. */
export const ACCION_MARCHADO_AJUSTE = 'pos_comanda_ajustada'
/** Se anuló una cuenta que tenía lo marchado: salió el papel ANULADO con todo lo marchado y lo marchado queda en cero. */
export const ACCION_CUENTA_ANULADA = 'pos_cuenta_anulada_marchada'
/** Filas de la bitácora que guardan el estado `marchado`: la más reciente de cualquiera de ellas manda. */
export const ACCIONES_MARCHADO = [ACCION_COMANDA, ACCION_MARCHADO_AJUSTE, ACCION_CUENTA_ANULADA] as const

/** Misma clave de línea que el POS (producto + talla/variante). */
export const claveLinea = (productId: number, variantId: number | null | undefined): string => `${productId}-${variantId ?? 'x'}`

// Las cantidades por peso llevan decimales: se comparan redondeadas a gramos.
const r3 = (n: number): number => Math.round(n * 1000) / 1000

/** Diferencia entre la cuenta de ahora y lo ya marchado. No guarda nada: quien llama decide si imprime y registra. */
export function calcularMarcha(lineas: readonly ComandaLineaEntrada[], previo: Marchado): ResultadoMarcha {
  const nuevas: ComandaGrupo[] = []
  const anuladas: ComandaAnulada[] = []
  const marchado: Marchado = {}
  let platosNuevos = 0

  const anular = (clave: string, cantidad: number): void => {
    const p = previo[clave]
    if (p && cantidad > 0) anuladas.push({ cantidad: r3(cantidad), nombre: p.n, peso: p.p, extra: p.e })
  }

  for (const { plato, extras } of agruparExtras(lineas)) {
    if (!plato.prep) continue
    const delta = r3(plato.cantidad - (previo[plato.clave]?.q ?? 0))
    const extrasNuevos = extras
      .map(x => ({ x, d: r3(x.cantidad - (previo[x.clave]?.q ?? 0)) }))

    const extraSuelto = esExtra(plato.product_name)
    if (delta > 0 || extrasNuevos.some(e => e.d > 0)) {
      nuevas.push({
        plato:  delta > 0 ? { cantidad: delta, nombre: plato.impreso, peso: plato.peso, ...(plato.nota?.trim() ? { nota: plato.nota.trim() } : {}) } : null,
        para:   plato.impreso,
        extras: extrasNuevos.filter(e => e.d > 0).map(e => ({ cantidad: e.d, nombre: e.x.impreso, peso: e.x.peso })),
      })
      if (delta > 0 && !extraSuelto) platosNuevos += plato.peso ? 1 : delta
    }
    if (delta < 0) anular(plato.clave, -delta)
    for (const e of extrasNuevos) if (e.d < 0) anular(e.x.clave, -e.d)

    marchado[plato.clave] = { q: r3(plato.cantidad), n: plato.impreso, e: extraSuelto, p: plato.peso }
    for (const x of extras) marchado[x.clave] = { q: r3(x.cantidad), n: x.impreso, e: true, p: x.peso }
  }

  // Lo marchado que ya no está en la cuenta (o dejó de ir a cocina): se anula completo.
  for (const [clave, p] of Object.entries(previo)) if (!(clave in marchado)) anular(clave, p.q)

  return { nuevas, anuladas, marchado, platosNuevos }
}

export const hayMarcha = (r: Pick<ResultadoMarcha, 'nuevas' | 'anuladas'>): boolean => r.nuevas.length > 0 || r.anuladas.length > 0

/** Lee el `marchado` guardado en la bitácora; tolera JSON viejo o malformado (vacío = nada marchado). */
export function parseMarchado(raw: unknown): Marchado {
  const obj = (raw && typeof raw === 'object' ? (raw as Record<string, unknown>).marchado : null)
  if (!obj || typeof obj !== 'object') return {}
  const out: Marchado = {}
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const l = v as Record<string, unknown> | null
    if (l && typeof l.q === 'number' && typeof l.n === 'string') out[k] = { q: l.q, n: l.n, e: l.e === true, p: l.p === true }
  }
  return out
}
