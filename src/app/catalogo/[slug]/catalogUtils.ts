import { hasUsablePhone } from '@/lib/customer-identity'
export function fmtUsd(n: number): string {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function fmtBs(n: number): string {
  return `Bs. ${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Cantidad visible: por peso "0,5 kg" (coma decimal, hasta gramos); por unidad, el entero tal cual. */
export function fmtCantidad(qty: number, byWeight: boolean | undefined): string {
  return byWeight ? `${qty.toLocaleString('es-VE', { maximumFractionDigits: 3 })} kg` : String(qty)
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

export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/* Links de navegación del catálogo — fuente única para el nav superior
   (CatalogoGrid) y la barra de cierre del footer, que si no los repetiría
   hardcodeados y podrían quedar desincronizados. */
export function catalogNav(slug: string): { href: string; label: string }[] {
  return [
    { href: `/catalogo/${slug}`,           label: 'Inicio' },
    { href: `/catalogo/${slug}/productos`, label: 'Catálogo' },
  ]
}

// Teléfono del checkout: 10-11 dígitos (con o sin el 0 inicial o el 58); la misma regla que aplica el servidor.
export function isValidVePhone(raw: string): boolean {
  return hasUsablePhone(raw)
}
