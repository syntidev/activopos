import { hasUsablePhone } from '@/lib/customer-identity'
import { normalizePhone } from '@/lib/utils'

export function fmtUsd(n: number): string {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function fmtBs(n: number): string {
  return `Bs. ${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export type CatalogCurrency = 'usd' | 'bs' | 'both'

/* REGLA SELLADA (CLAUDE.md, Monetario): todo precio del catálogo muestra USD
   Y Bs simultáneamente, sin toggle. Por eso esto devuelve siempre ambos y
   catalog_default_currency queda SIN efecto visible (decisión de Carlos,
   2026-09-24). Reactivar un ajuste de moneda es una decisión nueva que se
   discute aparte -- no se vuelve a leer el parámetro por accidente.
   Se conserva la firma para no tocar las superficies que lo consumen. */
/* Excepción sellada (CLAUDE.md): con catalog_price_display='usd_total_bs' (bsSoloTotal) cada PRECIO DE PRODUCTO va solo en $;
   el Bs se muestra en el total del carrito/checkout/WhatsApp. Quien pinta un total no usa showBs de aquí: usa fmtBs directo. */
export function currencyVisibility(_c: string, bsSoloTotal = false): { showUsd: boolean; showBs: boolean } {
  return { showUsd: true, showBs: !bsSoloTotal }
}

/** "CASCOS Y LENTES" → "Cascos y lentes". Un nombre que ya mezcla mayúsculas y minúsculas se respeta. */
export function nombreCategoria(nombre: string): string {
  return nombre === nombre.toUpperCase() ? nombre.charAt(0) + nombre.slice(1).toLowerCase() : nombre
}

export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

// Movido de CatalogoGrid.tsx -- ahora también lo usa CatalogHeader.tsx
// (compartido con kit-200k), fuente única.
export function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map(w => w[0]?.toUpperCase() ?? '')
    .join('')
}

// Teléfono del checkout: 10-11 dígitos (con o sin el 0 inicial o el 58); la misma regla que aplica el servidor.
export function isValidVePhone(raw: string): boolean {
  return hasUsablePhone(raw)
}

// Paleta EXACTA de src/components/products/CategoryModal.tsx (las 8 opciones que
// el admin puede elegir para una categoría) -- reusada acá solo como FALLBACK
// determinista cuando Category.color es null (hoy: todas las de OnBike lo son),
// para que el badge de categoría siempre se vea distinto por categoría aunque
// nadie lo haya configurado. Un color explícito del admin siempre gana.
const CATEGORY_FALLBACK_COLORS = ['#0038BD', '#16A34A', '#FBBF24', '#EF4444', '#7C3AED', '#EC4899', '#0891B2', '#64748B']

export function categoryBadgeColor(name: string, configured: string | null | undefined): string {
  if (configured) return configured
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0
  return CATEGORY_FALLBACK_COLORS[Math.abs(hash) % CATEGORY_FALLBACK_COLORS.length]
}

/** Texto de variante para el público: sin códigos internos. Quita un "(dígitos)" final (p. ej. "PRIZM 24K (80010452)"); el dato guardado no se toca. */
export function variantePublica(valor: string): string {
  return valor.replace(/\s*\(\d+\)\s*$/, '').trim() || valor
}

// Mensaje de WhatsApp para "consultar" un producto -- botón directo en la ficha
// (junto a Agregar al carrito) y en los estados sin precio/bajo pedido.
export function getConsultarWaUrl(phone: string, productName: string): string {
  if (!phone) return '#'
  return `https://wa.me/${normalizePhone(phone)}?text=${encodeURIComponent(`Hola, quiero consultar disponibilidad de: ${productName}`)}`
}
