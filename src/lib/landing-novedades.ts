import { KDS_NOMBRE, SALON_NOMBRE } from './kds-oferta'
import { PLAN_DISPLAY } from './plan-limits'
import type { CapturaApp, PlantillaCatalogo, PuntoNovedad, VarianteSegmento } from '@/types/landing-novedades'

/**
 * Contenido de las secciones nuevas de la landing y de /para-<segmento>: restaurantes y cafés, catálogo por plantillas y cobro
 * venezolano. UNA sola fuente para la portada y los segmentos.
 *
 * Regla: solo funciones que existen en main. `prueba` cita el archivo que lo demuestra (el reporte de la rama lo tabula).
 * Prohibido: cifras, clientes o testimonios inventados; nada fiscal; nada que esté solo en ramas sin integrar
 * (p. ej. "Combina con…" vive en feat/servicio-sugerencias, todavía no en main).
 * Las capturas son reales: tests/landing-novedades-capturas.spec.ts las toma de la app con dos negocios de demostración
 * de nombre inventado (scripts/seed-landing-novedades-zz.sql).
 */

const DIR = '/marketing/novedades'
const captura = (nombre: string, alt: string): CapturaApp => ({
  escritorio: `${DIR}/${nombre}-1440.webp`,
  telefono:   `${DIR}/${nombre}-390.webp`,
  alt,
})

/* ── Cobra como cobra Venezuela ── */

export const COBRO_CAPTURA: CapturaApp = {
  ...captura(
    'cobro',
    'Ventana de cobro de ActivoPOS: pago mixto con Pago Móvil en bolívares y Zelle en dólares, con 10 % de descuento por pagar en divisa',
  ),
  escritorioDims: { width: 1380, height: 1350 }, // recorte 920×900 de la ventana de cobro (×1.5)
}

export const COBRO_PUNTOS: PuntoNovedad[] = [
  {
    icono: 'moneda', titulo: 'Dólares y bolívares a la vez',
    texto: 'Cada precio sale en $ y en Bs con la tasa BCV del día, que se actualiza sola. Si la tasa no llega, usa la última: nunca te frena una venta.',
    prueba: 'src/lib/bcv.ts',
  },
  {
    icono: 'mixto', titulo: 'Pago mixto con vuelto',
    texto: 'Parte en Pago Móvil y parte en efectivo o Zelle, en el mismo cobro. Te dice cuánto falta y cuánto vuelto dar.',
    prueba: 'src/components/pos/CobroModal.tsx',
  },
  {
    icono: 'descuento', titulo: 'Descuento por pagar en divisa',
    texto: 'Si quieres, premias el pago en divisa con el porcentaje que tú decidas. En un pago mixto aplica solo a la parte en divisa.',
    prueba: 'src/lib/descuento-divisa.ts',
  },
  {
    icono: 'credito', titulo: 'Ventas a crédito',
    texto: 'Fíale a tu cliente con plazo, recibe abonos y mira en un solo lugar quién te debe y cuánto.',
    prueba: 'src/lib/client-credit.ts',
  },
]

/* ── Para restaurantes y cafés ── */

export const RESTAURANTE_CAPTURAS = {
  caja:    captura('modo-caja', 'Modo Caja de ActivoPOS en un café: cuentas abiertas por mesa a la izquierda, productos al centro y la cuenta de la Mesa 4 a la derecha'),
  mesero:  captura('mesero', 'Modo mesero en tableta: el mesero arma la cuenta de la mesa y Antonio le recuerda lo que toca en cada mesa'),
  opinion: captura('opinion', 'Página de opinión del cliente que abre el QR del ticket, con el enlace para reseñar en Google'),
} satisfies Record<string, CapturaApp>

export const RESTAURANTE_PUNTOS: PuntoNovedad[] = [
  {
    icono: 'cuentas', titulo: 'Modo Caja: una cuenta por mesa',
    texto: 'Abre cuentas por mesa o por nombre, marcha a cocina con su comanda, separa la cuenta o divídela en partes iguales.',
    prueba: 'src/lib/pos-modo-cuentas.ts',
  },
  {
    icono: 'tableta', titulo: 'Modo mesero en tableta',
    texto: 'El mesero entra con su PIN, toma el pedido, anota "sin cebolla" y lo marcha. No cobra: pide la cuenta y la caja cobra.',
    prueba: 'src/lib/pos-modo-mesero.ts',
  },
  {
    icono: 'cocina', titulo: KDS_NOMBRE,
    texto: `Los pedidos que mandas a cocina aparecen en una pantalla, con cronómetro. Con ${SALON_NOMBRE}, cada plato llega a su estación.`,
    prueba: 'src/lib/kds-oferta.ts',
  },
  {
    icono: 'antonio', titulo: 'Un asistente de servicio para tu equipo',
    texto: 'Le recuerda al mesero los rituales que tú defines (ofrecer algo de tomar, pasar a preguntar, ofrecer postre) y sugiere lo que tus clientes suelen pedir junto, sacado de tus ventas reales. Lo llamas como quieras: Antonio, Sofía o el nombre de tu casa.',
    prueba: 'src/lib/servicio/asistente.ts',
  },
  {
    icono: 'opinion', titulo: 'Opinión del cliente',
    texto: 'Con el QR del ticket o pasándole la tableta. La opinión llega solo a tu equipo y a todos se les ofrece reseñarte en Google.',
    prueba: 'src/lib/opinion.ts',
  },
  {
    icono: 'ticket', titulo: 'Ticket térmico y comprobante por WhatsApp',
    texto: 'Imprime en tu impresora térmica o manda el comprobante de la venta por WhatsApp o como imagen.',
    prueba: 'src/lib/comprobante.ts',
  },
]

/** Nota de plan de la cocina en pantalla (precios y nombres desde plan-limits vía kds-oferta). */
export const RESTAURANTE_NOTA_PLAN = `${KDS_NOMBRE} es un complemento de ${PLAN_DISPLAY.negocio_activo} y viene incluida en ${PLAN_DISPLAY.operacion}.`

/* ── Tu catálogo, tu estilo ── */

export const PLANTILLAS: PlantillaCatalogo[] = [
  {
    clave: 'premium', nombre: 'Premium',
    texto: 'Ficha completa de cada producto, marcas y selector de moneda: tu cliente ve cuánto ahorra si paga en divisa.',
    captura: captura('catalogo-premium', 'Ficha de un producto en la plantilla Premium del catálogo, con el selector para pagar en divisa o en bolívares'),
    prueba: 'src/app/catalogo-premium/[slug]/PrecioDivisa.tsx',
  },
  {
    clave: 'generic', nombre: 'Clásica',
    texto: 'Directa y rápida: categorías, buscador, carrito y el pedido te llega por WhatsApp.',
    captura: captura('catalogo-clasica', 'Plantilla Clásica del catálogo con categorías, productos en cuadrícula y el carrito al lado'),
    prueba: 'src/app/catalogo/[slug]',
  },
  {
    clave: 'carta', nombre: 'Carta',
    texto: 'Para restaurantes y cafés: tu menú con horario, platos favoritos de la casa y pedido directo.',
    captura: captura('catalogo-carta', 'Plantilla Carta de un café en el teléfono: nombre del local, horario y el plato favorito de la casa'),
    prueba: 'src/app/catalogo-carta',
  },
]

export const CATALOGO_EXTRAS: PuntoNovedad[] = [
  { icono: 'enlace',  titulo: 'Un solo enlace', texto: 'Cambias de plantilla y tu enlace sigue siendo el mismo.', prueba: 'src/lib/plantillas.ts' },
  { icono: 'dominio', titulo: 'Tu dominio propio', texto: 'Tu catálogo en tu propio dominio; nosotros lo conectamos.', prueba: 'src/lib/custom-domains.ts' },
  { icono: 'moneda',  titulo: 'Precios en $, total en Bs', texto: 'Si lo prefieres, cada producto va solo en $ y el total del pedido sale en $ y en Bs.', prueba: 'src/lib/cobro-precios.ts' },
  { icono: 'qr',      titulo: 'Código QR', texto: 'Para tu mostrador, tus mesas o tus redes.', prueba: 'src/lib/plan-features.ts' },
]

export const CATALOGO_NOTA_PLAN = `El catálogo viene con ${PLAN_DISPLAY.negocio_activo} y ${PLAN_DISPLAY.operacion}.`

/* ── /para-<segmento> ── */

/** Segmentos de comida (slugs de la tabla `segments`). El resto: tienda si vende productos, servicio si no. */
const SEGMENTOS_COMIDA = new Set(['restaurante', 'comida-rapida', 'panaderia', 'cafeteria', 'cafe', 'heladeria', 'pasteleria'])

export function variantePara(slug: string, mode: 'product' | 'service' | 'hybrid'): VarianteSegmento {
  if (SEGMENTOS_COMIDA.has(slug)) return 'comida'
  return mode === 'service' ? 'servicio' : 'tienda'
}
