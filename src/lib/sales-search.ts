import type { Prisma } from '@prisma/client'

/**
 * Búsqueda híbrida del Historial de ventas (convención de CLAUDE.md): un solo campo, AND entre palabras,
 * OR entre campos, parcial y sin distinguir mayúsculas ni acentos (collation utf8mb4_unicode_ci).
 *
 * Campos: ticket, cliente (nombre, teléfono, cédula), método y referencia de pago, cajero y — lo que faltaba —
 * los PRODUCTOS de la venta (nombre, SKU, código de barras, talla/color). "cloudmonster 3 black" encuentra la
 * venta aunque el nombre no se escriba completo ni en orden.
 */

export const SALES_SEARCH_MAX_LEN = 60
export const SALES_SEARCH_MAX_TOKENS = 5
const MIN_DIGITS = 3
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/

/** Palabras de la búsqueda (máx. 5, texto ≤ 60). Vacía o inválida → null (sin filtro). */
export function salesSearchTokens(raw: string | null): string[] | null {
  const q = (raw ?? '').trim()
  if (q.length === 0 || q.length > SALES_SEARCH_MAX_LEN || CONTROL_CHARS_RE.test(q)) return null
  return q.split(/\s+/).slice(0, SALES_SEARCH_MAX_TOKENS)
}

/** Lo que una palabra puede encontrar dentro de UNA línea de venta. */
function itemByToken(token: string): Prisma.SaleItemWhereInput {
  return {
    OR: [
      { product_name: { contains: token } },
      { product: { sku: { contains: token } } },
      { product: { barcode: { contains: token } } },
      { variant: { valor: { contains: token } } },
      { variant: { sku: { contains: token } } },
      { variant: { barcode: { contains: token } } },
    ],
  }
}

/** Una línea cuyo producto cumple TODAS las palabras (para contar unidades vendidas de ese producto). */
export function saleItemBySearch(tokens: readonly string[]): Prisma.SaleItemWhereInput {
  return { AND: tokens.map(itemByToken) }
}

/** Cada palabra debe aparecer en algún campo de la venta o en alguna de sus líneas. */
export function salesBySearch(tokens: readonly string[]): Prisma.SaleWhereInput {
  return {
    AND: tokens.map(token => {
      const digits = token.replace(/\D/g, '')
      return {
        OR: [
          { ticket_number: { contains: token } },
          { client_name: { contains: token } },
          { client: { name: { contains: token } } },
          { client: { phone: { contains: token } } },
          { client: { cedula: { contains: token } } },
          ...(digits.length >= MIN_DIGITS && digits !== token
            ? [{ client: { phone: { contains: digits } } }, { client: { cedula: { contains: digits } } }]
            : []),
          { cashier: { name: { contains: token } } },
          { payments: { some: { payment_method: { name: { contains: token } } } } },
          { payments: { some: { reference: { contains: token } } } },
          { items: { some: itemByToken(token) } },
        ],
      }
    }),
  }
}
