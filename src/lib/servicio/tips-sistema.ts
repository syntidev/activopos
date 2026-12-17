/**
 * Consejos de uso de ActivoPOS (F5), para el dueño en Escritorio y Tu Día: uno al día, rotando. Cada consejo nombra el
 * archivo del código que prueba que la función existe tal como se describe (verificado al escribirlo; la tabla completa con
 * la evidencia está en claude/REPORTE_NUBE_Servicio_F5.md). Si una función cambia de nombre o de lugar, se corrige aquí.
 * Puro y sin red: sirve en el servidor y en el cliente.
 */

export interface TipSistema {
  id:      string
  texto:   string
  /** El mismo consejo en trato formal (versión "Asistente"). */
  usted:   string
  /** Pantalla donde se usa. */
  href:    string
  accion:  string
  /** Archivo que prueba que existe (no se muestra al usuario; lo lee el test). */
  archivo: string
  /** Texto literal que ese archivo contiene y que prueba la función (tests/servicio-sistema.spec.ts lo busca). */
  evidencia: string
}

export const TIPS_SISTEMA: readonly TipSistema[] = [
  {
    id: 'historial-producto', href: '/ventas', accion: 'Abrir Ventas',
    texto: 'En Ventas, el buscador encuentra un ticket por producto, SKU, cliente, teléfono, cédula o referencia de pago.',
    usted: 'En Ventas, el buscador encuentra un ticket por producto, SKU, cliente, teléfono, cédula o referencia de pago.',
    archivo: 'src/app/(dashboard)/ventas/VentasPage.tsx',
    evidencia: "Busca por producto, SKU, ticket, cliente, teléfono, cédula o referencia de pago.",
  },
  {
    id: 'excel-reportes', href: '/reportes', accion: 'Abrir Reportes',
    texto: 'Cada reporte se descarga en Excel con «Exportar Excel», listo para tu contador.',
    usted: 'Cada reporte se descarga en Excel con «Exportar Excel», listo para su contador.',
    archivo: 'src/app/(dashboard)/reportes/ReportesClient.tsx',
    evidencia: "aria-label=\"Exportar Excel\"",
  },
  {
    id: 'pago-mixto', href: '/pos', accion: 'Ir al POS',
    texto: 'Al cobrar, «Pago mixto» reparte la venta entre varios métodos (Bs y $) y te dice el vuelto.',
    usted: 'Al cobrar, «Pago mixto» reparte la venta entre varios métodos (Bs y $) y le dice el vuelto.',
    archivo: 'src/components/pos/CobroModal.tsx',
    evidencia: "Cubierto${mixedDiff < -0.01 ? ` · Vuelto",
  },
  {
    id: 'imprimir-cuenta', href: '/pos', accion: 'Ir al POS',
    texto: '«Imprimir cuenta» en el ticket del POS saca el corte de consumo sin cobrar ni cerrar el ticket.',
    usted: '«Imprimir cuenta» en el ticket del POS saca el corte de consumo sin cobrar ni cerrar el ticket.',
    archivo: 'src/app/(dashboard)/pos/TicketPanel.tsx',
    evidencia: "title=\"Imprimir cuenta (no cobra, no cierra el ticket)\"",
  },
  {
    id: 'cotizacion-venta', href: '/cotizaciones', accion: 'Abrir Cotizaciones',
    texto: 'Una cotización se convierte en venta con un toque, sin volver a cargar los productos.',
    usted: 'Una cotización se convierte en venta con un toque, sin volver a cargar los productos.',
    archivo: 'src/app/(dashboard)/cotizaciones/page.tsx',
    evidencia: "/convert`, { method: 'POST' })",
  },
  {
    id: 'escaner-camara', href: '/pos', accion: 'Ir al POS',
    texto: 'Sin lector de barras: en el POS, el escáner usa la cámara del teléfono o la tableta.',
    usted: 'Sin lector de barras: en el POS, el escáner usa la cámara del teléfono o la tableta.',
    archivo: 'src/components/pos/ScannerModal.tsx',
    evidencia: "html5-qrcode",
  },
  {
    id: 'tickets-a-la-vez', href: '/pos', accion: 'Ir al POS',
    texto: 'Atiende a varios clientes a la vez: cada pestaña del POS es un ticket aparte y se puede renombrar.',
    usted: 'Atienda a varios clientes a la vez: cada pestaña del POS es un ticket aparte y se puede renombrar.',
    archivo: 'src/components/pos/DraftTabs.tsx',
    evidencia: "onRename",
  },
  {
    id: 'tu-dia', href: '/tu-dia', accion: 'Abrir Tu Día',
    texto: 'Tu Día te cuenta en un párrafo cómo va el día: ventas contra ayer, lo más vendido y lo que vence en crédito.',
    usted: 'Tu Día le cuenta en un párrafo cómo va el día: ventas contra ayer, lo más vendido y lo que vence en crédito.',
    archivo: 'src/app/(dashboard)/tu-dia/page.tsx',
    evidencia: "cxcVenceUsd",
  },
]

/** El consejo del día (clave del día del negocio "AAAA-MM-DD"): rota por la lista, el mismo para todo el día. */
export function tipDelDia(diaKey: string): TipSistema {
  const dias = Math.floor(Date.parse(`${diaKey}T00:00:00Z`) / 86_400_000)
  const i = ((Number.isFinite(dias) ? dias : 0) % TIPS_SISTEMA.length + TIPS_SISTEMA.length) % TIPS_SISTEMA.length
  return TIPS_SISTEMA[i]
}
