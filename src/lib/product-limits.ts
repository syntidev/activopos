import { z } from 'zod'

/**
 * Topes de los números que llegan del panel de productos. Sin ellos un valor absurdo (1e20) pasaba Zod y
 * reventaba la columna Decimal → 500. Fuera de rango = error de validación (Zod), nunca 500.
 */
export const MAX_PRICE_USD = 1_000_000
export const MAX_QTY = 1_000_000
export const MAX_SORT_ORDER = 100_000
export const MAX_NOTES = 500

/** Precio o costo en USD: 0 … 1 000 000. */
export const priceUsd = () => z.number().min(0).max(MAX_PRICE_USD)
/** Existencia o mínimo de stock: 0 … 1 000 000 (decimal en lo que se mide). */
export const stockQty = () => z.number().min(0).max(MAX_QTY)
/** Movimiento de stock (entrada o ajuste): −1 000 000 … 1 000 000. */
export const stockDelta = () => z.number().min(-MAX_QTY).max(MAX_QTY)
/** Orden manual: entero 0 … 100 000. */
export const sortOrder = () => z.number().int().min(0).max(MAX_SORT_ORDER)
