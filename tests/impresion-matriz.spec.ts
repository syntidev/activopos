/**
 * MATRIZ DE IMPRESIÓN (Carlos, 2026-12-16): cada interruptor de Configuración › Impresión contra cada papel que sale
 * por la térmica (ticket de venta y cuenta de Modo Caja), en 58 y 80 mm. Funciones puras: corre sin base de datos
 *   npx playwright test tests/impresion-matriz.spec.ts --no-deps
 * Si un interruptor se agrega o deja de respetarse, esta prueba falla.
 */
import { test, expect } from '@playwright/test'
import { layoutSaleTicket, renderPreview, colsForPaper, encodeTicket, TEXTO_QR_OPINION } from '../src/lib/printing/escpos'
import { layoutCuenta } from '../src/lib/printing/comanda-layout'
import { DEFAULT_PRINT_SETTINGS, type ThermalPaper, type ThermalTicketData, type ThermalTicketFlags } from '../src/types/thermal'
import type { CuentaImpresion } from '../src/types/comanda'

const PAPELES: ThermalPaper[] = ['58mm', '80mm']
const PRODUCTOS = ['Aurelio Burger', 'Blue Cheese']

function venta(flags: Partial<ThermalTicketFlags>, print: Partial<typeof DEFAULT_PRINT_SETTINGS>, instagram: string | null): ThermalTicketData {
  return {
    business: {
      name: 'Café Conbike', rif: 'J-1', address: 'C.C. La Redoma', phone: '0414', footer: null, logo_url: null,
      catalog_slug: 'cafeconbike', site: 'cafeconbike.com', site_custom: true, paper: null, instagram,
    },
    print: { ...DEFAULT_PRINT_SETTINGS, ...print },
    flags: {
      show_description: false, show_bs: true, show_foreign: true, foreign_format: 'usd', show_address: true, show_phone: true,
      show_customer_data: false, show_rif: false, show_cashier_name: true, show_bcv_rate: true, show_payment_method: true, ...flags,
    },
    sale: {
      ticket_number: 'ACT-00009', sold_at: '2026-12-16T17:00:00.000Z', cashier_name: 'Cajera Uno', client_name: null, client_phone: null,
      total_usd: 26, total_bs: 24433.65, rate: 939.7554, descuento_divisa: null,
      items: [
        { name: PRODUCTOS[0], variant_label: null, description: null, quantity: 1, price_per_unit_usd: 14, subtotal_usd: 14, subtotal_bs: 13156.58, discount_usd: 0 },
        { name: PRODUCTOS[1], variant_label: null, description: null, quantity: 1, price_per_unit_usd: 12, subtotal_usd: 12, subtotal_bs: 11277.06, discount_usd: 0 },
      ],
      payments: [{ method: 'Efectivo USD', amount_usd: 26 }],
    },
  }
}

const bool = [true, false]

for (const paper of PAPELES) {
  test(`ticket de venta ${paper}: simple × Bs × tasa × cajero × método × Instagram`, () => {
    const cols = colsForPaper(paper)
    for (const ticket_simple of bool) for (const show_bs of bool) for (const show_bcv_rate of bool)
    for (const show_cashier_name of bool) for (const show_payment_method of bool) for (const show_instagram of bool) {
      const t = venta({ show_bs, show_bcv_rate, show_cashier_name, show_payment_method }, { ticket_simple, show_instagram }, show_instagram ? '@cafeconbike' : null)
      const txt = renderPreview(layoutSaleTicket(t, paper), paper)
      const caso = JSON.stringify({ paper, ticket_simple, show_bs, show_bcv_rate, show_cashier_name, show_payment_method, show_instagram })

      // Ticket simple: nunca productos; siempre los DOS totales.
      for (const p of PRODUCTOS) expect(txt.includes(p), `${caso} producto ${p}`).toBe(!ticket_simple)
      expect(txt, caso).toContain('TOTAL $:')
      if (ticket_simple || show_bs) expect(txt, caso).toContain('TOTAL Bs:')
      else expect(txt, caso).not.toContain('TOTAL Bs:')
      // Cada interruptor apagado = no aparece.
      expect(txt.includes('Tasa BCV'), caso).toBe(show_bcv_rate)
      expect(txt.includes('Cajera Uno'), caso).toBe(show_cashier_name)
      expect(txt.includes('Efectivo USD'), caso).toBe(show_payment_method)
      expect(txt.includes('@cafeconbike'), caso).toBe(show_instagram)
      // Fijos.
      expect(txt, caso).toContain('Powered by ActivoPOS.com')
      expect(txt, caso).not.toContain('939.7554')
      expect(txt, caso).toContain('Documento no fiscal')
      // Nada se sale del papel.
      for (const l of txt.split('\n')) expect(l.length, `${caso} línea larga: «${l}»`).toBeLessThanOrEqual(cols)
    }
  })

  test(`ticket de venta ${paper}: QR de opinión del cliente según ajuste × simple`, () => {
    const cols = colsForPaper(paper)
    const url = 'https://activopos.com/opina/2n.tdx9xs.q.AbCdEfGhIjKlMnOpQrStUv'
    for (const ticket_simple of bool) for (const conQr of bool) {
      const L = layoutSaleTicket(venta({}, { ticket_simple }, null), paper, { opinionUrl: conQr ? url : null })
      const txt = renderPreview(L, paper)
      const caso = JSON.stringify({ paper, ticket_simple, conQr })
      expect(txt.includes(TEXTO_QR_OPINION), caso).toBe(conQr)
      expect(txt.includes('[ QR opinion ]'), caso).toBe(conQr)
      expect(L.filter(l => l.kind === 'qr' && l.data === url).length, caso).toBe(conQr ? 1 : 0)
      // El QR no cambia nada de lo demás: totales y pie siguen.
      expect(txt, caso).toContain('TOTAL $:')
      expect(txt, caso).toContain('Powered by ActivoPOS.com')
      for (const l of txt.split('\n')) expect(l.length, `${caso} línea larga: «${l}»`).toBeLessThanOrEqual(cols)
      // Bytes ESC/POS: el QR nativo (GS ( k) solo si el ajuste lo pide.
      const bytes = Array.from(encodeTicket(L, { codepage: 'ascii', openDrawer: false }))
      const gsk = bytes.some((b, i) => b === 0x1D && bytes[i + 1] === 0x28 && bytes[i + 2] === 0x6B)
      expect(gsk, caso).toBe(conQr)
    }
  })

  test(`cuenta de Modo Caja ${paper}: simple × tasa × cajero × divisa`, () => {
    const cols = colsForPaper(paper)
    for (const simple of bool) for (const tasa of bool) for (const atendio of bool) for (const conDivisa of bool) {
      const c: CuentaImpresion = {
        etiqueta: 'Mesa 5', usuario: 'Cajera Uno', at: '2026-12-16T17:50:00.000Z',
        lineas: [{ cantidad: 1, nombre: 'Baconise Doble', peso: false, subtotal_usd: 12, extra: false }],
        subtotal_usd: 12, descuento_usd: 0, cargo_usd: 0, iva_usd: 0, total_usd: 12, total_bs: 11277.06, rate: 939.7554,
        divisa: conDivisa ? { texto: 'Pagando en divisa: $10.20 (−15 %)', total_usd: 10.2 } : null,
        simple, tasa, atendio,
      }
      const txt = renderPreview(layoutCuenta(c, 'Café Conbike', '', paper), paper)
      const caso = JSON.stringify({ paper, simple, tasa, atendio, conDivisa })
      expect(txt.includes('Baconise Doble'), caso).toBe(!simple)
      expect(txt, caso).toContain('TOTAL $:')
      expect(txt, caso).toContain('TOTAL Bs:')
      expect(txt.includes('Tasa BCV'), caso).toBe(tasa)
      expect(txt.includes('Cajera Uno'), caso).toBe(atendio)
      expect(txt.includes('$10.20'), caso).toBe(conDivisa)
      expect(txt, caso).not.toContain('939.7554')
      expect(txt, caso).toContain('Powered by ActivoPOS.com')
      for (const l of txt.split('\n')) expect(l.length, `${caso} línea larga: «${l}»`).toBeLessThanOrEqual(cols)
    }
  })
}
