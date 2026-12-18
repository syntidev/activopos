// Opinión del cliente — lectura y guardado del lado servidor (página pública, API pública y "Pásale la tableta").
// Sin sesión en la página pública: todo sale del token firmado (lib/opinion.ts) y de la venta a la que apunta.

import { prisma } from '@/lib/prisma'
import { createNotification } from '@/lib/notifications'
import { sendPushToBusinessSubscribers } from '@/lib/push-notify'
import { marcaTicket } from '@/lib/marca-ticket'
import { esOpinionBaja, readOpinionSettings, verificarOpinion } from '@/lib/opinion'
import { guardarConfirmaciones, preguntasDeVenta } from '@/lib/servicio/verificado'
import type { ConfirmacionCliente, OpinionChip, OpinionOrigen, OpinionPublica } from '@/types/opinion'

export type EstadoOpinion =
  | { estado: 'lista'; saleId: number; businessId: number; origen: OpinionOrigen; publica: OpinionPublica }
  | { estado: 'invalido' | 'caducado' | 'usado' | 'apagado'; publica: OpinionPublica | null }

const VENTA_SELECT = {
  id: true, business_id: true, status: true,
  opinion: { select: { id: true } },
  business: { select: { name: true, logo_path: true, catalog_slug: true, catalog_active: true, settings: true } },
} as const

/** Qué puede hacer quien abre /opina/<token>: opinar, o por qué no (mensaje claro en la página). */
export async function estadoOpinion(token: string): Promise<EstadoOpinion> {
  const t = verificarOpinion(token)
  if (!t.ok && t.motivo === 'invalido') return { estado: 'invalido', publica: null }
  // Caducado: igual se lee el negocio para mostrar su nombre (el saleId del token ya está verificado por la firma).
  const saleId = t.ok ? t.saleId : parseInt(token.split('.')[0], 36)
  const venta = await prisma.sale.findUnique({ where: { id: saleId }, select: VENTA_SELECT })
  if (!venta || (venta.status !== 'paid' && venta.status !== 'partial_return')) return { estado: 'invalido', publica: null }

  const ajustes = readOpinionSettings(venta.business.settings)
  const publica: OpinionPublica = {
    negocio:    venta.business.name,
    logo_url:   marcaTicket(venta.business, venta.business_id).logoUrl,
    google_url: ajustes.google_url,
  }
  if (!t.ok) return { estado: 'caducado', publica }
  if (!ajustes.activo) return { estado: 'apagado', publica }
  if (venta.opinion) return { estado: 'usado', publica }
  // Servicio verificable: 0 a 2 preguntas sí/no de los rituales de su mesa, solo en el teléfono del cliente (QR).
  const preguntas = t.origen === 'qr' ? await preguntasDeVenta(venta.business_id, venta.id).catch(() => []) : []
  return { estado: 'lista', saleId: venta.id, businessId: venta.business_id, origen: t.origen, publica: { ...publica, preguntas } }
}

export interface OpinionEntrada {
  rating:     number
  comentario: string | null
  chips:      OpinionChip[]
  /** Respuestas opcionales a las preguntas de su mesa (solo QR). Nunca bloquean el guardado de la opinión. */
  confirmaciones?: ConfirmacionCliente[]
}

export type ResultadoGuardar = { ok: true } | { ok: false; estado: 'invalido' | 'caducado' | 'usado' | 'apagado' }

/**
 * Guarda la opinión de una venta. La mesa y quien atendió se copian de la venta (snapshot interno); el cliente no los
 * escribe. Un segundo envío con el mismo token choca con sale_id único → 'usado'. Opinión ≤2: alerta al dueño.
 */
export async function guardarOpinion(token: string, e: OpinionEntrada): Promise<ResultadoGuardar> {
  const est = await estadoOpinion(token)
  if (est.estado !== 'lista') return { ok: false, estado: est.estado }

  const venta = await prisma.sale.findUnique({
    where:  { id: est.saleId },
    select: {
      atencion_label: true, atendio_id: true, draft_label: true, cashier_id: true,
      table_order: { select: { waiter_id: true, table: { select: { label: true } } } },
    },
  })
  if (!venta) return { ok: false, estado: 'invalido' }
  const mesa = venta.atencion_label ?? venta.table_order?.table?.label ?? venta.draft_label ?? null
  const atendioId = venta.atendio_id ?? venta.table_order?.waiter_id ?? venta.cashier_id

  try {
    const fila = await prisma.customerFeedback.create({
      data: {
        business_id: est.businessId,
        sale_id:     est.saleId,
        rating:      e.rating,
        comentario:  e.comentario,
        chips:       e.chips,
        mesa,
        atendio_id:  atendioId,
        origen:      est.origen,
      },
      select: { id: true },
    })
    if (est.origen === 'qr' && e.confirmaciones && e.confirmaciones.length > 0) {
      // Best-effort: la opinión ya quedó guardada; una falla aquí no la tumba.
      await guardarConfirmaciones(est.businessId, est.saleId, e.confirmaciones).catch(() => 0)
    }
    if (esOpinionBaja(e.rating)) await alertarOpinionBaja(est.businessId, fila.id, e.rating, mesa)
    return { ok: true }
  } catch (err) {
    // P2002 = sale_id único: dos envíos a la vez con el mismo token.
    if (typeof err === 'object' && err !== null && 'code' in err && (err as { code: unknown }).code === 'P2002') return { ok: false, estado: 'usado' }
    throw err
  }
}

/** Alerta en Notificaciones (y push a los equipos suscritos) para que el dueño reaccione el mismo día. Sin nombre del mesero. */
async function alertarOpinionBaja(businessId: number, feedbackId: number, rating: number, mesa: string | null): Promise<void> {
  const titulo = `Opinión baja: ${rating} de 5`
  const cuerpo = `${mesa ? `${mesa}. ` : ''}Revísala hoy en Reportes › Opiniones.`
  await createNotification(businessId, 'opinion_baja', titulo, cuerpo, 'customer_feedback', feedbackId)
  void sendPushToBusinessSubscribers(businessId, { title: titulo, body: cuerpo, url: '/reportes/opiniones' }).catch(() => {})
}
