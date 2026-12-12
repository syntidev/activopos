import { z } from 'zod'

/**
 * Bloque de confianza bajo el precio de la ficha premium: business.settings.ficha_confianza = lista de textos cortos
 * que escribe el negocio (ej. "Retiro en tienda"). Sin valor (o inválido) = lista vacía = el bloque no se muestra.
 * Ninguna afirmación viene escrita en el código.
 */
export const FICHA_CONFIANZA_MAX_ITEMS = 5
export const FICHA_CONFIANZA_MAX_CHARS = 80

export const fichaConfianzaInputSchema = z
  .array(z.string().trim().min(1, 'El texto no puede estar vacío').max(FICHA_CONFIANZA_MAX_CHARS, `Cada texto admite máximo ${FICHA_CONFIANZA_MAX_CHARS} caracteres`))
  .max(FICHA_CONFIANZA_MAX_ITEMS, `Máximo ${FICHA_CONFIANZA_MAX_ITEMS} textos`)

export function readFichaConfianza(settings: unknown): string[] {
  const r = fichaConfianzaInputSchema.safeParse((settings as Record<string, unknown> | null)?.ficha_confianza)
  return r.success ? r.data : []
}
