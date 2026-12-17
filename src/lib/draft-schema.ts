import { z } from 'zod'

export const draftItemSchema = z.object({
  product_id:   z.number().int().positive(),
  quantity:     z.number().positive(),
  variant_id:   z.number().int().positive().optional(),
  // Un borrador no lleva descuento de línea: el POS nunca lo envía y un borrador se puede cobrar con PATCH /pay a su total
  // guardado. El descuento autorizado va por authorize-discount (PIN) o POST /api/sales (tope max_discount_pct).
  discount_usd: z.number().min(0).max(0, 'El borrador no acepta descuento por línea').default(0),
  // Nota de cocina de la línea ("sin cebolla"). Vacía = sin nota. Sale en la comanda (Modo Caja / Modo mesero).
  nota:         z.string().trim().max(80).optional(),
})

export type DraftItem = z.infer<typeof draftItemSchema>
