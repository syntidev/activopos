import { parsePrintSettings, instagramHandle, PIE_ACTIVOPOS } from '@/lib/print-settings'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { readDescuentoDivisaVenta } from '@/lib/descuento-divisa-venta'
import { marcaTicket } from '@/lib/marca-ticket'
import { ticketQtyUnit } from '@/lib/printing/qty-unit'
import QRCode from 'qrcode'
import { readOpinionSettings, rutaOpinionTicket } from '@/lib/opinion'
import { planDelTicket, serialesDelTicket } from '@/lib/kredix/ticket'
import { fechaCorta, textoFinanciado } from '@/lib/kredix/plan'

type RouteContext = { params: { id: string } }

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function fmt2(n: number): string {
  // Separador de miles del panel: 42,289.00 (no 42289.00).
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtDate(d: Date): string {
  return d.toLocaleString('es-VE', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

/* Medidas por formato EN mm/pt (no px): el driver de la térmica escala los px y la Courier fina sale cortada y
   desvaída. Patrón probado en Kredix con la Xprinter XP-58: ancho = papel, padding 3mm, Arial en negrita, solo negro. */
const FORMATS = {
  // Ancho = área IMPRIMIBLE del cabezal (58mm → 48mm, 80mm → 72mm): con el ancho del papel el último carácter se cortaba.
  '58mm':  { page: '58mm auto', width: '48mm',  font: '9pt',  pad: '0 1mm'  },
  '80mm':  { page: '80mm auto', width: '72mm',  font: '10pt', pad: '0 1.5mm' },
  'carta': { page: 'letter',    width: '700px', font: '12px', pad: '12px' },
} as const

/** Origen público con el que se llegó al panel (detrás de Nginx: x-forwarded-*). El QR de opinión se arma con él. */
function origenPublico(req: NextRequest): string {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host
  const proto = req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '')
  return `${proto}://${host}`
}

export async function GET(req: NextRequest, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()

    const id = parseInt(params.id, 10)
    if (isNaN(id)) return new Response('ID inválido', { status: 400 })

    const bid = session.businessId

    const [sale, business] = await Promise.all([
      db.sale.findFirst({
        where: { id }, // business_id inyectado por el tenant layer
        include: {
          items: {
            select: {
              id:           true,
              product_name: true,
              quantity:     true,
              price_per_unit_usd: true,
              subtotal_usd: true,
              subtotal_bs:  true,
              discount_usd: true,
              // Descripción viva del producto, no un snapshot de la venta:
              // SaleItem no la persiste. Un ticket reimpreso muestra la
              // descripción de hoy, no la del día de la venta.
              product: { select: { description: true, sale_mode: true, unit_label: true } },
              variant: { select: { valor: true } },
            },
            orderBy: { id: 'asc' },
          },
          payments: {
            include: { payment_method: { select: { name: true, is_kredix: true } } },
          },
          cashier: { select: { name: true } },
          table_order: { select: { table: { select: { label: true } }, waiter: { select: { name: true } } } },
          tips: { select: { amount_usd: true, amount_bs: true } },
          // Una venta con cliente elegido del listado guarda client_id pero
          // deja client_name/client_phone en null (solo se llenan cuando el
          // nombre se tipea suelto en el POS). Sin esta relación el ticket
          // no imprimiría cliente en el camino más común.
          client: { select: { name: true, phone: true } },
          // Opinión del cliente: si ya opinó, el QR no se vuelve a imprimir.
          opinion: { select: { id: true } },
        },
      }),
      // Business es la raíz del tenant (no tiene business_id) → no se filtra.
      db.business.findUnique({
        where:  { id: bid },
        select: {
          name:          true,
          address:       true,
          phone:         true,
          rif:           true,
          ticket_footer: true,
          catalog_slug:  true,
          catalog_active: true,
          logo_path:     true,
          settings:      true,
          catalog_instagram: true,
          iva_enabled:   true,
          iva_pct:       true,
          ticket_format:              true,
          ticket_show_description:    true,
          ticket_show_bs:             true,
          ticket_show_foreign:        true,
          ticket_foreign_format:      true,
          ticket_show_address:        true,
          ticket_show_phone:          true,
          ticket_show_customer_data:  true,
          ticket_show_rif:            true,
          ticket_show_cashier_name:   true,
          ticket_show_bcv_rate:       true,
          ticket_show_payment_method: true,
        },
      }),
    ])

    if (!sale)     return new Response('Venta no encontrada', { status: 404 })
    // Descuento por pago en divisa: una línea aparte; cada producto se imprime sin su parte (no se cuenta dos veces).
    const dd = await readDescuentoDivisaVenta(bid, sale.id)
    // Puente Kredix: por línea con serial, «Serial registrado en Kredix» o «Serial pendiente en Kredix» (ActivoPOS no guarda el serial).
    const kredixSerial = await serialesDelTicket(bid, sale.id)
    // Venta financiada con plan (adenda v1.2): «Financiado por Kredix · N cuotas» y las cuotas que devolvió Kredix.
    const kredixPlan = await planDelTicket(bid, sale.id)
    if (!business) return new Response('Negocio no encontrado', { status: 404 })

    const fmt = FORMATS[business.ticket_format as keyof typeof FORMATS] ?? FORMATS['58mm']

    // Ticket simple (Configuración › Impresión): siempre los dos totales, $ y Bs, sin importar las columnas.
    const simpleCfg = parsePrintSettings(business.settings).ticket_simple
    const showBs = business.ticket_show_bs || simpleCfg
    /* La API impide guardar ambos en false, pero un UPDATE manual contra la DB
       sí podría dejarlos así. Si pasa, cae a divisas antes que imprimir un
       ticket sin un solo monto. */
    const showForeign = business.ticket_show_foreign || !showBs || simpleCfg

    const isRef = business.ticket_foreign_format === 'ref'
    const fForeign = (n: number): string => (isRef ? `REF ${fmt2(n)}` : `$${fmt2(n)}`)
    const fBs = (n: number): string => `Bs. ${fmt2(n)}`
    // El rótulo sigue al formato: "TOTAL USD: REF 22.00" se contradice solo.
    const foreignLabel = isRef ? 'REF' : 'USD'

    const totalUsd  = Number(sale.total_usd)
    const totalBs   = Number(sale.total_bs)
    const rate      = Number(sale.rate_used)
    const ivaEnabled = business.iva_enabled
    const ivaPct    = Number(business.iva_pct ?? 0)

    let subtotalUsd: number
    let ivaAmount: number
    // IVA desconectado -- ver auditoría 2026-07-16, no borrar (riesgo fiscal:
    // esta matemática inversa fabricaba una línea de IVA a partir del total
    // ya cobrado, que nunca se persistió realmente como impuesto separado).
    if (false && ivaEnabled && ivaPct > 0) {
      subtotalUsd = totalUsd / (1 + ivaPct / 100)
      ivaAmount   = totalUsd - subtotalUsd
    } else {
      subtotalUsd = totalUsd + (dd?.usd ?? 0) // antes del descuento por pago en divisa (que va en su línea)
      ivaAmount   = 0
    }

    // IVA desconectado -- ver auditoría 2026-07-16, no borrar. Esta línea
    // se imprimía SIEMPRE ("IVA (0%): $0.00"), sin condicional, en todo
    // ticket reimpreso -- rastro visual de IVA vigente aunque iva_enabled
    // fuera false. Hallazgo adicional durante esta auditoría, mismo criterio.
    const ivaLineHtml = false
      ? `<div class="row"><span>IVA (${ivaEnabled ? ivaPct : 0}%):</span><span>$${fmt2(ivaAmount)}</span></div>`
      : ''

    const itemsHtml = sale.items.map(item => {
      const qty  = Number(item.quantity)
      // 20 caracteres en total: con talla se recorta el nombre del producto para que la talla siempre salga impresa.
      const talla = item.variant?.valor
      const name  = talla
        ? `${esc(item.product_name.slice(0, Math.max(0, 19 - talla.length)))} ${esc(talla)}`
        : esc(item.product_name).slice(0, 20)
      const share = dd?.lineas.get(item.id) ?? 0
      const disc = Math.max(0, Number(item.discount_usd) - share)
      // El monto por línea sigue al mismo interruptor que los totales: si el
      // negocio apagó divisas, el ítem se imprime en Bs, no desaparece.
      const amount = showForeign
        ? fForeign(Number(item.subtotal_usd) + share)
        : fBs(Number(item.subtotal_bs) + share * Number(sale.rate_used))
      const descLine = business.ticket_show_description && item.product.description
        ? `<div style="font-size:0.85em;margin-left:6px">${esc(item.product.description).slice(0, 60)}</div>`
        : ''
      const discLine = disc > 0
        ? `<div class="row" style="font-size:0.9em"><span>  Desc.:</span><span>-${fForeign(disc)}</span></div>`
        : ''
      // Por peso / medida: "0,5 kg × nombre" (la cantidad sola no dice si son kilos); por unidad sigue "2× nombre".
      const unit     = ticketQtyUnit(item.product.sale_mode, item.product.unit_label)
      const qtyLabel = unit
        ? `${qty.toLocaleString('es-VE', { maximumFractionDigits: 3 })} ${esc(unit)} &times;`
        : `${qty}&times;`
      const serial = kredixSerial.get(item.id)
      const serialLine = serial ? `<div style="font-size:0.85em;margin-left:6px" data-ticket-kredix-serial>${serial}</div>` : ''
      return `<div class="row"><span>${qtyLabel} ${name}</span><span>${amount}</span></div>${descLine}${discLine}${serialLine}`
    }).join('')

    const paymentsHtml = business.ticket_show_payment_method
      ? sale.payments.map(p =>
          `<div class="row"><span>Método: ${esc(p.payment_method.name)}</span><span>${fForeign(Number(p.amount_usd))}</span></div>`
          + (p.payment_method.is_kredix ? `<div style="font-size:0.85em" data-ticket-kredix>${textoFinanciado(kredixPlan?.numero_cuotas)}</div>` : '')
        ).join('')
      : ''
    // Plan de cuotas: siempre visible (aunque el ticket oculte los métodos), con cada cuota en $ y Bs a la tasa de la venta.
    const kredixPlanHtml = kredixPlan
      ? `<div class="hr"></div><div class="b" data-ticket-kredix-plan>${textoFinanciado(kredixPlan.numero_cuotas)}</div>`
        + (kredixPlan.cuotas ?? []).map(c =>
          `<div class="row" data-ticket-kredix-cuota><span>Cuota ${c.numero} · ${fechaCorta(c.vence)}</span><span>${showForeign ? fForeign(c.monto_usd) : fBs(c.monto_usd * rate)}</span></div>`
          + (showForeign && showBs ? `<div class="row" style="font-size:0.85em"><span></span><span>${fBs(c.monto_usd * rate)}</span></div>` : '')
        ).join('')
      : ''

    // Propina: aparte del total (no suma a total_usd), en USD y Bs.
    const tipUsd = sale.tips.reduce((a, t) => a + Number(t.amount_usd), 0)
    const tipBs  = sale.tips.reduce((a, t) => a + Number(t.amount_bs), 0)
    const tipsHtml = sale.tips.length > 0
      ? `<div class="hr"></div><div class="row b"><span>PROPINA ${foreignLabel}:</span><span>${fForeign(tipUsd)}</span></div><div class="row"><span>PROPINA Bs:</span><span>${fBs(tipBs)}</span></div><div>(no incluida en el total)</div>`
      : ''

    const clientName  = sale.client_name  ?? sale.client?.name  ?? null
    const clientPhone = sale.client_phone ?? sale.client?.phone ?? null

    const customerHtml = business.ticket_show_customer_data && (clientName || clientPhone)
      ? [
          clientName  ? `<div>Cliente: ${esc(clientName)}</div>`       : '',
          clientPhone ? `<div>Tel. cliente: ${esc(clientPhone)}</div>` : '',
          '<div class="hr"></div>',
        ].join('')
      : ''

    // Marca del NEGOCIO (lib/marca-ticket): su logo (/uploads/ o /storage/tenants/<id>/) y su dominio propio si lo tiene; nunca el logo de ActivoPOS.
    const marca = marcaTicket(business, bid)
    const catalogUrl = marca.sitio
      ? `<div class="c" style="margin-top:4px" data-ticket-sitio>${esc(marca.sitio)}</div>`
      : ''
    const logoHtml = marca.logoUrl
      ? `<div class="c" style="margin-bottom:2px"><img src="${esc(marca.logoUrl)}" alt="" class="logo" data-ticket-logo></div>`
      : ''

    // Ajustes de impresión del negocio: ticket simple (solo totales) e Instagram al pie.
    const printCfg  = parsePrintSettings(business.settings)
    const simple    = printCfg.ticket_simple
    const instagram = printCfg.show_instagram ? instagramHandle(business.catalog_instagram) : null

    // QR de opinión del cliente (Configuración › Opinión del cliente): opcional por ajuste, misma regla que la térmica.
    const opinionPath = rutaOpinionTicket(readOpinionSettings(business.settings), sale, sale.opinion !== null)
    const opinionHtml = opinionPath
      ? `<div class="c" style="margin-top:4px" data-ticket-opinion>¿Cómo te atendimos? Opina aquí:</div><div class="c qr">${await QRCode.toString(`${origenPublico(req)}${opinionPath}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' })}</div>`
      : ''

    const footerMsg = business.ticket_footer
      ? `<div class="c" style="margin:4px 0">${esc(business.ticket_footer)}</div>`
      : ''

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Ticket ${esc(sale.ticket_number)}</title>
<style>
@page { size: ${fmt.page}; margin: 2mm 1mm; }
*     { box-sizing: border-box; margin: 0; padding: 0; }
body  {
  font-family: Arial, Helvetica, sans-serif;
  font-weight: 700;
  font-size: ${fmt.font};
  line-height: 1.25;
  width: ${fmt.width};
  color: #000;
  background: #fff;
  padding: ${fmt.pad};
  margin: 0 auto;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.c   { text-align: center; }
.b   { font-weight: 900; font-size: 1.1em; }
.biz { font-size: 1.3em; font-weight: 900; margin-bottom: 2px; }
.qr svg { width: 28mm; height: 28mm; margin: 2px auto; display: block; }
.logo { max-width: 60%; max-height: 64px; object-fit: contain; filter: grayscale(1); }
.hr  { border: none; border-top: 1px dashed #000; margin: 3px 0; }
.row { display: flex; justify-content: space-between; gap: 2mm; margin: 1px 0; }
.row > span:first-child { flex: 1; min-width: 0; overflow-wrap: break-word; }
.row > span:last-child  { white-space: nowrap; text-align: right; }
@media print {
  @page { size: ${fmt.page}; margin: 0; }
}
</style>
<script>window.onload = () => window.print()</script>
</head>
<body>
${logoHtml}
<div class="c biz">${esc(business.name)}</div>
${business.ticket_show_rif     && business.rif     ? `<div class="c">RIF: ${esc(business.rif)}</div>` : ''}
${business.ticket_show_address && business.address ? `<div class="c">${esc(business.address)}</div>` : ''}
${business.ticket_show_phone   && business.phone   ? `<div class="c">Tel: ${esc(business.phone)}</div>` : ''}
<div class="hr"></div>
<div>Ticket: ${esc(sale.ticket_number)}</div>
<div>Fecha:  ${sale.sold_at ? fmtDate(sale.sold_at) : '—'}</div>
${business.ticket_show_cashier_name ? `<div>Cajero: ${esc(sale.cashier.name)}</div>` : ''}
${sale.table_order ? `<div>Mesa: ${esc(sale.table_order.table?.label ?? '')}</div>${sale.table_order.waiter ? `<div>Mesonero: ${esc(sale.table_order.waiter.name)}</div>` : ''}` : ''}
<div class="hr"></div>
${customerHtml}
${simple ? '' : `${itemsHtml}
<div class="hr"></div>
${showForeign ? `<div class="row"><span>SUBTOTAL:</span><span>${fForeign(subtotalUsd)}</span></div>` : ''}
${ivaLineHtml}`}
${!simple && dd ? `<div class="row"><span>Desc. pago en divisa:</span><span>-${showForeign ? fForeign(dd.usd) : fBs(dd.usd * Number(sale.rate_used))}</span></div>` : ''}
${showForeign ? `<div class="row b"><span>TOTAL ${foreignLabel}:</span><span>${fForeign(totalUsd)}</span></div>` : ''}
${showBs      ? `<div class="row b"><span>TOTAL Bs:</span><span>${fBs(totalBs)}</span></div>` : ''}
${business.ticket_show_bcv_rate ? `<div class="row"><span>Tasa BCV:</span><span>${fmt2(rate)}</span></div>` : ''}
<div class="hr"></div>
${paymentsHtml}
${kredixPlanHtml}
${tipsHtml}
<div class="hr"></div>
${footerMsg}
<div class="c">&#161;Gracias por su compra!</div>
${opinionHtml}
<div class="hr"></div>
${catalogUrl}
${instagram ? `<div class="c">Instagram: ${esc(instagram)}</div>` : ''}
<div class="c" style="font-size:0.8em;margin-top:4px">${PIE_ACTIVOPOS}</div>
</body>
</html>`

    return new Response(html, {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })
  } catch (e) {
    if (e instanceof TenantError) return new Response(e.message, { status: e.status })
    throw e
  }
}
