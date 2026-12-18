import { prisma } from '@/lib/prisma'
import { businessDateKey, fromBound, toBoundExclusive } from '@/lib/business-day'
import { createNotification } from '@/lib/notifications'
import { formatBs, formatUsd } from '@/lib/restaurante'
import { netSalesByAttendant, REALIZED_SALE_STATUSES } from '@/lib/sales-returns'
import { cobradoDeSugerencias } from './generado'
import { readServicioAjustes } from './momentos'
import { leerAjustes, tiposDeCategoria } from './server'
import type { ServicioAjustes } from './momentos'
import { diasDeSemana, etiquetaSemana, lunesSemanaPasada } from './semana'
import type { MetricasPersona, ReconocimientoDTO } from '@/types/servicio'

/**
 * Estímulo al equipo (servicio F4) — lado servidor. TODO sale de datos internos del negocio:
 *   servicio_checks (rituales), servicio_sugerencias (venta sugerida), customer_feedback (opinión PRIVADA, por atendio_id
 *   copiado de la venta: el cliente nunca nombra a nadie) y sales (mesas, ticket y lo vendido, vía sales-returns.ts).
 * PROHIBIDO aquí: reseñas de Google, enlaces o clics a Google, o cualquier dato en que el cliente nombre al mesero
 * (política de reseñas de Google: sin cuotas ni premios por reseñas). tests/servicio-equipo.spec.ts lo revisa.
 *
 * Servicio verificable (Carlos, 2026-12-17): "si todos dan a la acción de que lo hicieron, no hay forma de validarlo". El
 * «Hecho» del mesero es su lista personal (rituales.hechos, informativo) y NO suma en reconocimientos, mesa perfecta, avisos ni
 * CSV. Suma solo lo comprobable: el ritual que el cliente confirma en /opina (servicio_checks.cliente_confirma), la sugerencia
 * cuyo producto está en la venta cobrada, los postres y bebidas VENDIDOS (sale_items) y la opinión del cliente.
 * business_id siempre lo pasa quien llama desde getSession().
 */

/** Momentos de los avisos del sistema (no son rituales del dueño): no cuentan ni como marcados. */
const MOMENTOS_SISTEMA = ['quieta', 'combina']
/** Opinión mínima para "Mesa perfecta". */
export const OPINION_MESA_PERFECTA = 4

const r2 = (x: number): number => Math.round(x * 100) / 100

export const TITULO_RECONOCIMIENTO: Record<ReconocimientoDTO['tipo'], string> = {
  mejor_servicio: 'Mejor servicio',
  postres:        'Más postres vendidos',
  mesa_perfecta:  'Mesa perfecta',
}

function vacia(userId: number, nombre: string, rol: string): MetricasPersona {
  return {
    user_id: userId, nombre, rol,
    rituales: { hechos: 0, ahora_no: 0 },
    verificado: { confirmados: 0, negados: 0 },
    sugerencias: { mostradas: 0, agregadas: 0, cobradas: 0, generado: { usd: 0, bs: 0 } },
    opinion: { promedio: null, cantidad: 0 },
    mesas: 0, vendido: { usd: 0, bs: 0 }, ticket: null, postres: 0, bebidas: 0, mesas_perfectas: 0,
  }
}

/** ¿La línea sigue vendida (no se devolvió entera)? */
const vendida = (i: { quantity: unknown; return_items: Array<{ qty: unknown }> }): boolean =>
  Number(i.quantity) - i.return_items.reduce((a, r) => a + Number(r.qty), 0) > 0

/**
 * Métricas del servicio por persona entre dos días de negocio (inclusivos). Con `soloUserId`, solo esa persona (y siempre
 * la devuelve, aunque no tenga datos): "Mi turno" nunca lee filas de otra persona.
 */
export async function metricasEquipo(businessId: number, desde: string, hasta: string, soloUserId?: number): Promise<MetricasPersona[]> {
  const gte = fromBound(desde)
  const lt = toBoundExclusive(hasta)
  const quien = soloUserId !== undefined ? { user_id: soloUserId } : {}
  const atendio = soloUserId !== undefined ? { atendio_id: soloUserId } : { atendio_id: { not: null } }
  const cobradas = { business_id: businessId, status: { in: [...REALIZED_SALE_STATUSES] }, sold_at: { gte, lt }, ...atendio }

  const [checks, sugerencias, opiniones, ventas, perfectasCand, vendidas, categorias] = await Promise.all([
    prisma.servicioCheck.findMany({
      where:  { business_id: businessId, created_at: { gte, lt }, ...quien },
      select: { user_id: true, ritual_id: true, momento: true, estado: true, cliente_confirma: true },
    }),
    prisma.servicioSugerencia.findMany({
      where:  { business_id: businessId, created_at: { gte, lt }, ...quien },
      select: { user_id: true, cuenta_id: true, producto_id: true, tipo: true, resultado: true },
    }),
    prisma.customerFeedback.groupBy({
      by:     ['atendio_id'],
      where:  { business_id: businessId, created_at: { gte, lt }, ...atendio },
      _avg:   { rating: true },
      _count: { id: true },
    }),
    netSalesByAttendant(businessId, gte, lt, soloUserId),
    // Candidatas a "Mesa perfecta": cuentas cobradas en el rango con opinión privada ≥ 4.
    prisma.sale.findMany({
      where:  { ...cobradas, atencion_draft_id: { not: null }, opinion: { rating: { gte: OPINION_MESA_PERFECTA } } },
      select: { atendio_id: true, atencion_draft_id: true },
    }),
    // Postres y bebidas VENDIDOS: líneas de las mesas cobradas que atendió (lo devuelto entero no cuenta).
    prisma.sale.findMany({
      where:  cobradas,
      select: {
        id: true, atendio_id: true,
        items: { select: { quantity: true, product: { select: { category_id: true } }, return_items: { where: { return: { status: 'approved' } }, select: { qty: true } } } },
      },
    }),
    leerAjustes(businessId).then(a => tiposDeCategoria(businessId, a)),
  ])

  // Lo verificable de las cuentas candidatas (las marcas pudieron ser antes del rango: una mesa que abrió el domingo a la noche).
  const cuentasCand = perfectasCand.flatMap(v => (v.atencion_draft_id === null ? [] : [v.atencion_draft_id]))
  const [checksCand, sugerenciasCand] = cuentasCand.length === 0 ? [[], []] : await Promise.all([
    prisma.servicioCheck.findMany({
      where:  { business_id: businessId, cuenta_id: { in: cuentasCand }, ritual_id: { not: null }, cliente_confirma: { not: null } },
      select: { cuenta_id: true, cliente_confirma: true },
    }),
    prisma.servicioSugerencia.findMany({
      where:  { business_id: businessId, cuenta_id: { in: cuentasCand }, resultado: 'agregada' },
      select: { cuenta_id: true, producto_id: true },
    }),
  ])
  const cobrado = await cobradoDeSugerencias(businessId, [
    ...sugerencias.filter(s => s.resultado === 'agregada').map(s => s.cuenta_id),
    ...sugerenciasCand.map(s => s.cuenta_id),
  ])

  const ids = new Set<number>()
  checks.forEach(c => ids.add(c.user_id))
  sugerencias.forEach(s => ids.add(s.user_id))
  opiniones.forEach(o => { if (o.atendio_id !== null) ids.add(o.atendio_id) })
  ventas.forEach((_, id) => ids.add(id))
  if (soloUserId !== undefined) { ids.clear(); ids.add(soloUserId) }

  const usuarios = ids.size === 0 ? [] : await prisma.user.findMany({
    where: { business_id: businessId, id: { in: Array.from(ids) } }, select: { id: true, name: true, role: true },
  })
  const porId = new Map<number, MetricasPersona>(usuarios.map(u => [u.id, vacia(u.id, u.name, u.role)]))
  // Quien pide siempre recibe su fila (un super_admin de soporte no es usuario de este negocio: sale vacía).
  if (soloUserId !== undefined && !porId.has(soloUserId)) porId.set(soloUserId, vacia(soloUserId, '', ''))
  const de = (id: number | null): MetricasPersona | undefined => (id === null ? undefined : porId.get(id))

  // Rituales: lo marcado (informativo) y lo que el cliente confirmó o negó (verificado).
  for (const c of checks) {
    const p = de(c.user_id)
    if (!p || MOMENTOS_SISTEMA.includes(c.momento)) continue
    if (c.estado === 'hecho') p.rituales.hechos += 1
    else if (c.estado === 'omitido') p.rituales.ahora_no += 1
    if (c.ritual_id === null || c.cliente_confirma === null) continue
    if (c.cliente_confirma) p.verificado.confirmados += 1
    else p.verificado.negados += 1
  }
  for (const s of sugerencias) {
    const p = de(s.user_id)
    if (!p) continue
    p.sugerencias.mostradas += 1
    if (s.resultado !== 'agregada') continue
    p.sugerencias.agregadas += 1
    const dinero = cobrado.get(`${s.cuenta_id}:${s.producto_id}`)
    if (!dinero) continue
    p.sugerencias.cobradas += 1
    p.sugerencias.generado.usd += dinero.usd; p.sugerencias.generado.bs += dinero.bs
  }

  const tipoDeCat = new Map(categorias.map(c => [c.id, c.tipo]))
  for (const v of vendidas) {
    const p = de(v.atendio_id)
    if (!p) continue
    const tipos = new Set(v.items.filter(vendida).map(i => (i.product.category_id === null ? 'otro' : tipoDeCat.get(i.product.category_id) ?? 'otro')))
    if (tipos.has('postre')) p.postres += 1
    if (tipos.has('bebida')) p.bebidas += 1
  }

  for (const o of opiniones) {
    const p = de(o.atendio_id)
    if (!p || o._count.id === 0) continue
    p.opinion = { promedio: Math.round((o._avg.rating ?? 0) * 100) / 100, cantidad: o._count.id }
  }
  ventas.forEach((v, uid) => {
    const p = porId.get(uid)
    if (!p) return
    p.mesas = v.count
    p.vendido = v.net
    p.ticket = v.count > 0 ? { usd: r2(v.net.usd / v.count), bs: r2(v.net.bs / v.count) } : null
  })

  // Mesa perfecta: opinión ≥ 4, ningún "no" del cliente y al menos una prueba (ritual confirmado por el cliente o sugerencia
  // cobrada). Nunca la marca sola: una mesa con todo «Hecho» y nada comprobable no es perfecta.
  const confirma = new Map<number, boolean[]>()
  for (const c of checksCand) if (c.cliente_confirma !== null) confirma.set(c.cuenta_id, [...(confirma.get(c.cuenta_id) ?? []), c.cliente_confirma])
  const sugCobrada = new Set(sugerenciasCand.filter(x => cobrado.has(`${x.cuenta_id}:${x.producto_id}`)).map(x => x.cuenta_id))
  for (const v of perfectasCand) {
    const p = de(v.atendio_id)
    if (!p || v.atencion_draft_id === null) continue
    const respuestas = confirma.get(v.atencion_draft_id) ?? []
    if (respuestas.includes(false)) continue
    if (respuestas.includes(true) || sugCobrada.has(v.atencion_draft_id)) p.mesas_perfectas += 1
  }

  return Array.from(porId.values())
    .map(p => ({ ...p, sugerencias: { ...p.sugerencias, generado: { usd: r2(p.sugerencias.generado.usd), bs: r2(p.sugerencias.generado.bs) } } }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
}

const coma = (x: number): string => x.toLocaleString('es-VE', { maximumFractionDigits: 1 })

/**
 * Reconocimientos de una semana, calculados de las métricas (sin tabla propia: se recalculan igual cada vez).
 *  - Mejor servicio: mayor opinión interna promedio con al menos `equipo_min_opiniones` opiniones (empate: más opiniones).
 *  - Más postres vendidos: más mesas cobradas con postre en la venta (al menos 1).
 *  - Mesa perfecta: cada persona con al menos una mesa perfecta (opinión ≥ 4 y algo verificado, sin un "no" del cliente).
 * Nada de esto usa lo marcado por el equipo («Hecho»): solo lo verificable.
 * Un empate exacto reconoce a todos los empatados.
 */
export function calcularReconocimientos(personas: MetricasPersona[], ajustes: Pick<ServicioAjustes, 'equipo_min_opiniones'>): ReconocimientoDTO[] {
  const out: ReconocimientoDTO[] = []
  const r = (tipo: ReconocimientoDTO['tipo'], p: MetricasPersona, detalle: string): ReconocimientoDTO =>
    ({ tipo, titulo: TITULO_RECONOCIMIENTO[tipo], user_id: p.user_id, nombre: p.nombre, detalle })

  const conOpinion = personas.filter(p => p.opinion.promedio !== null && p.opinion.cantidad >= ajustes.equipo_min_opiniones)
  if (conOpinion.length > 0) {
    const mejor = conOpinion.reduce((a, b) => {
      const pa = a.opinion.promedio ?? 0, pb = b.opinion.promedio ?? 0
      return pb > pa || (pb === pa && b.opinion.cantidad > a.opinion.cantidad) ? b : a
    })
    conOpinion.filter(p => p.opinion.promedio === mejor.opinion.promedio && p.opinion.cantidad === mejor.opinion.cantidad)
      .forEach(p => out.push(r('mejor_servicio', p, `${coma(p.opinion.promedio ?? 0)} de 5 en ${p.opinion.cantidad} opiniones`)))
  }
  const maxPostres = Math.max(0, ...personas.map(p => p.postres))
  if (maxPostres > 0) {
    personas.filter(p => p.postres === maxPostres)
      .forEach(p => out.push(r('postres', p, `Postre vendido en ${p.postres} ${p.postres === 1 ? 'mesa' : 'mesas'}`)))
  }
  personas.filter(p => p.mesas_perfectas > 0)
    .forEach(p => out.push(r('mesa_perfecta', p, `${p.mesas_perfectas} ${p.mesas_perfectas === 1 ? 'mesa perfecta' : 'mesas perfectas'}`)))
  return out
}

/** Métricas y reconocimientos de la semana que empieza en `lunes`. */
export async function semanaDelEquipo(businessId: number, lunes: string): Promise<{ personas: MetricasPersona[]; reconocimientos: ReconocimientoDTO[]; ajustes: ServicioAjustes }> {
  const negocio = await prisma.business.findUnique({ where: { id: businessId }, select: { settings: true } })
  const ajustes = readServicioAjustes(negocio?.settings)
  const { desde, hasta } = diasDeSemana(lunes)
  const personas = await metricasEquipo(businessId, desde, hasta)
  return { personas, reconocimientos: calcularReconocimientos(personas, ajustes), ajustes }
}

/* ── Resumen semanal en Notificaciones del dueño ── */

export const TIPO_NOTIF_SEMANA = 'servicio_semana'
/** entity_id de la notificación: el lunes como número (2026-12-14 → 20261214), para no repetirla. */
export const claveSemana = (lunes: string): number => Number(lunes.replace(/-/g, ''))
export const lunesDeClave = (n: number): string => { const s = String(n); return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` }

/** negocio:lunes → en curso (evita dos avisos si la campana y el panel llegan a la vez) o "sin actividad" hasta tal hora. */
const revisadas: Map<string, number> = ((globalThis as { __servicioSemana?: Map<string, number> }).__servicioSemana ??= new Map())
/** Una semana sin actividad no se recalcula en cada consulta de la campana: se vuelve a mirar a la hora. */
const SIN_ACTIVIDAD_MS = 60 * 60_000
const EN_CURSO = Number.POSITIVE_INFINITY

/**
 * Texto del resumen (positivo, sin ranking): primero lo VERIFICADO (opinión del cliente, rituales que el cliente confirmó,
 * venta sugerida cobrada, postres vendidos) y los reconocimientos; al final lo marcado por el equipo, como dato informativo.
 */
export function textoResumen(lunes: string, personas: MetricasPersona[], reconocimientos: ReconocimientoDTO[]): { titulo: string; cuerpo: string } {
  const suma = (f: (p: MetricasPersona) => number): number => personas.reduce((a, p) => a + f(p), 0)
  const hechos = suma(p => p.rituales.hechos)
  const marcados = hechos + suma(p => p.rituales.ahora_no)
  const opiniones = suma(p => p.opinion.cantidad)
  const sumaOp = suma(p => (p.opinion.promedio ?? 0) * p.opinion.cantidad)
  const si = suma(p => p.verificado.confirmados)
  const respondidas = si + suma(p => p.verificado.negados)
  const cobradas = suma(p => p.sugerencias.cobradas)
  const usd = suma(p => p.sugerencias.generado.usd)
  const bs = suma(p => p.sugerencias.generado.bs)
  const postres = suma(p => p.postres)
  const partes: string[] = []
  if (opiniones > 0) partes.push(`Opinión de los clientes: ${coma(sumaOp / opiniones)} de 5 (${opiniones} ${opiniones === 1 ? 'opinión' : 'opiniones'}).`)
  if (respondidas > 0) partes.push(`Rituales confirmados por los clientes: ${si} de ${respondidas} respuestas.`)
  if (cobradas > 0) partes.push(`Venta sugerida cobrada: ${cobradas}, ${formatUsd(r2(usd))} / ${formatBs(r2(bs))}.`)
  if (postres > 0) partes.push(`Mesas con postre vendido: ${postres}.`)
  const porTitulo = new Map<string, string[]>()
  for (const x of reconocimientos) porTitulo.set(x.titulo, [...(porTitulo.get(x.titulo) ?? []), x.nombre])
  if (porTitulo.size > 0) partes.push(`Reconocimientos (solo con lo verificado): ${Array.from(porTitulo, ([t, n]) => `${t}: ${n.join(', ')}`).join('; ')}.`)
  if (marcados > 0) partes.push(`Marcado por el equipo (informativo, no suma): ${hechos} de ${marcados} rituales «Hecho».`)
  return { titulo: `Tu equipo, semana del ${etiquetaSemana(lunes)}`, cuerpo: partes.join(' ') }
}

/**
 * Crea (una sola vez) el resumen de la última semana cerrada en Notificaciones, si el dueño lo tiene encendido y hubo
 * actividad de servicio. Se llama al abrir la campana del dueño y el panel de desempeño: no hay tareas programadas en el
 * VPS, así que el aviso aparece la primera vez que el dueño mira después del domingo. Best-effort: nunca rompe a quien llama.
 */
export async function asegurarResumenSemanal(businessId: number, hoy: string = businessDateKey()): Promise<void> {
  const lunes = lunesSemanaPasada(hoy)
  const clave = `${businessId}:${lunes}`
  if ((revisadas.get(clave) ?? 0) > Date.now()) return
  revisadas.set(clave, EN_CURSO)
  try {
    const negocio = await prisma.business.findUnique({ where: { id: businessId }, select: { settings: true } })
    if (!readServicioAjustes(negocio?.settings).equipo_resumen) return // apagado: se vuelve a mirar si lo encienden
    const ya = await prisma.notification.findFirst({
      where: { business_id: businessId, type: TIPO_NOTIF_SEMANA, entity_id: claveSemana(lunes) }, select: { id: true },
    })
    if (ya) return
    const { personas, reconocimientos } = await semanaDelEquipo(businessId, lunes)
    const hubo = personas.some(p => p.rituales.hechos + p.rituales.ahora_no + p.sugerencias.mostradas + p.opinion.cantidad > 0)
    if (!hubo) { revisadas.set(clave, Date.now() + SIN_ACTIVIDAD_MS); return }
    const { titulo, cuerpo } = textoResumen(lunes, personas, reconocimientos)
    await createNotification(businessId, TIPO_NOTIF_SEMANA, titulo, cuerpo, TIPO_NOTIF_SEMANA, claveSemana(lunes))
  } catch {
    /* best-effort: se reintenta en la próxima consulta */
  } finally {
    if (revisadas.get(clave) === EN_CURSO) revisadas.delete(clave)
  }
}
