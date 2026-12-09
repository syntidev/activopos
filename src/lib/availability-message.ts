import { normalizePhone } from '@/lib/utils'

/** wa.me para una duda general sobre un producto. '' si el negocio no tiene teléfono. */
export function questionWaUrl(phone: string, name: string, pageUrl: string): string {
  const digits = normalizePhone(phone)
  if (!digits) return ''
  return `https://wa.me/${digits}?text=${encodeURIComponent(`Hola, tengo una duda sobre: ${name}. ${pageUrl}`.trim())}`
}

/** wa.me para preguntar por un producto o variante (por defecto: cuándo vuelve el agotado). '' si el negocio no tiene teléfono. */
export function availabilityWaUrl(
  phone: string, name: string, variantLabel: string | null, pageUrl: string,
  pregunta = 'Hola, quiero saber cuándo vuelve a estar disponible',
): string {
  const digits = normalizePhone(phone)
  if (!digits) return ''
  const subject = variantLabel ? `${name} - ${variantLabel}` : name
  const text = `${pregunta}: ${subject}. ${pageUrl}`.trim()
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
}
