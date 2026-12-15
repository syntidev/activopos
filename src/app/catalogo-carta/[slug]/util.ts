import { fmtBsNumero, fmtBsTexto } from '@/lib/format-bs'
import { CARTA_ALLERGEN_LABEL, type CartaAllergen, type CartaTag } from '@/lib/carta/vocab'
import type { CartaSettings } from '@/lib/carta/settings'

export const cx = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(' ')


/** Clase CSS de cada etiqueta (picante = rojo, vegetariano = verde, keto = neutro, nuevo = oro, de la casa = acento). */
export const TAG_CLASS: Record<CartaTag, 'tagPicante' | 'tagVeg' | 'tagKeto' | 'tagNuevo' | 'tagCasa'> = {
  picante: 'tagPicante', vegetariano: 'tagVeg', keto: 'tagKeto', nuevo: 'tagNuevo', de_la_casa: 'tagCasa',
}

export const allergenText = (list: readonly CartaAllergen[]): string => list.map(a => CARTA_ALLERGEN_LABEL[a]).join(', ')

/** USD como siempre ($11.00); Bs en formato venezolano (Bs. 1.234,56) con el formateador único de src/lib/format-bs.ts, igual que el panel. */
export const fmtUsd = (n: number): string => '$' + n.toFixed(2)
export const fmtBs = fmtBsTexto

export const fmtRate = fmtBsNumero

/** Sin acentos ni mayúsculas: "maria" encuentra "María" (convención de búsqueda del proyecto). */
export const plano = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export const initialOf = (name: string): string => name.trim().charAt(0).toUpperCase()

/** ¿El plato necesita pasar por la ficha antes de agregarse? (tamaños u opciones obligatorias). */
export const needsFicha = (d: { sizes: unknown[]; groups: { required: boolean }[] }): boolean => d.sizes.length > 0 || d.groups.some(g => g.required)

/**
 * Ley visual D (.doc/SISTEMA_Diseno_Carta.md) = tema por defecto de la plantilla. Aplica cuando el negocio no eligió otra
 * identidad: paleta Brasa (la de siempre por defecto), estilo casual y sin acento propio. Otra paleta, "fine" o un acento
 * elegido en el panel conservan su aspecto (se respeta el mecanismo de colores del negocio).
 */
export const esLeyD = (s: CartaSettings): boolean => s.preset === 'brasa' && s.style === 'casual' && s.accent === null

/** Número de sección tipo impreso: 1 → "01". */
export const numSeccion = (i: number): string => String(i + 1).padStart(2, '0')

/** Texto opcional del negocio en settings (p. ej. carta_lema, carta_frase): solo si existe y no está vacío; nunca se inventa. */
export const textoAjuste = (settings: unknown, clave: string): string | null => {
  const v = ((settings ?? {}) as Record<string, unknown>)[clave]
  return typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, 120) : null
}
