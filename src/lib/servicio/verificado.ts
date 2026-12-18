import { prisma } from '@/lib/prisma'
import { preguntaDeRitual } from './momentos'
import type { Momento } from './momentos'
import type { PreguntaCliente } from '@/types/opinion'

/**
 * Servicio verificable (Carlos, 2026-12-17): "si todos marcan que lo hicieron, no hay forma de validarlo". El «Hecho» del
 * mesero queda como su lista personal; un ritual solo cuenta como VERIFICADO si el cliente lo confirma en /opina/<token>.
 *
 * Las preguntas salen de los rituales marcados «Hecho» en la cuenta de esa venta (sales.atencion_draft_id), traducidos a una
 * pregunta fija de sí/no (momentos.ts: preguntaDeRitual). Nunca se muestra el texto que guardó el mesero ni el nombre de
 * nadie: solo preguntas de una lista cerrada. Opcionales, sin premio, y la invitación a Google sale igual a todos.
 * Solo en el QR del cliente (su teléfono): en "Pásale la tableta" el dispositivo es del local y no se pregunta.
 */

/** Máximo de preguntas por opinión (Carlos: 1 o 2, que no canse). */
export const PREGUNTAS_MAX = 2
/** Solo rituales del dueño (ritual_id): los avisos del sistema ("quieta", "Combina con…") no tienen ritual y nunca se preguntan. */
/** Primero lo que mueve la venta y lo que el cliente recuerda mejor. */
const ORDEN: Momento[] = ['plato_fuerte', 'combina', 'chequeo', 'abrir', 'primer_plato', 'marchar', 'pedir_cuenta', 'cobrada']

interface CheckPregunta { id: number; ritual_texto: string; momento: string }

/** De los rituales marcados de una cuenta, las preguntas (una por texto de pregunta), en orden y con tope. Puro. */
export function elegirPreguntas(checks: readonly CheckPregunta[]): PreguntaCliente[] {
  const vistas = new Set<string>()
  const out: Array<PreguntaCliente & { orden: number }> = []
  for (const c of checks) {
    const texto = preguntaDeRitual(c.ritual_texto, c.momento)
    const orden = ORDEN.indexOf(c.momento as Momento)
    if (!texto || orden < 0 || vistas.has(texto)) continue
    vistas.add(texto)
    out.push({ id: c.id, texto, orden })
  }
  return out.sort((a, b) => a.orden - b.orden || a.id - b.id).slice(0, PREGUNTAS_MAX).map(({ id, texto }) => ({ id, texto }))
}

/** Preguntas para el cliente de una venta cobrada (vacío si la venta no nació de una cuenta o nadie marcó un ritual). */
export async function preguntasDeVenta(businessId: number, saleId: number): Promise<PreguntaCliente[]> {
  const venta = await prisma.sale.findFirst({ where: { id: saleId, business_id: businessId }, select: { atencion_draft_id: true } })
  if (!venta?.atencion_draft_id) return []
  const checks = await prisma.servicioCheck.findMany({
    where:   { business_id: businessId, cuenta_id: venta.atencion_draft_id, estado: 'hecho', ritual_id: { not: null } },
    orderBy: { id: 'asc' },
    select:  { id: true, ritual_texto: true, momento: true },
  })
  return elegirPreguntas(checks)
}

/**
 * Guarda las respuestas del cliente. Solo se aceptan ids que la venta de verdad pregunta (se recalculan aquí: el cliente no
 * puede confirmar un ritual de otra mesa). Lo que no responde queda en null (no cuenta ni a favor ni en contra).
 */
export async function guardarConfirmaciones(businessId: number, saleId: number, respuestas: ReadonlyArray<{ id: number; si: boolean }>): Promise<number> {
  if (respuestas.length === 0) return 0
  const validas = new Set((await preguntasDeVenta(businessId, saleId)).map(p => p.id))
  let n = 0
  for (const r of respuestas) {
    if (!validas.has(r.id)) continue
    const u = await prisma.servicioCheck.updateMany({ where: { id: r.id, business_id: businessId }, data: { cliente_confirma: r.si } })
    n += u.count
  }
  return n
}
