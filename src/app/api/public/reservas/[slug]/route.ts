import { randomUUID } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { codigoNuevo, enviarCorreoReserva, resolverExtrasPublicos, resumenPedido } from '@/lib/reserva-pedido'
import { hashCodigo } from '@/lib/reserva-codigo'
import { reservaPublicLimiter, getClientIp } from '@/lib/rate-limit'
import { parseKitConfig, validateFranelaCorte } from '@/lib/kit-config'
import { kitAcceso } from '@/lib/evento'
import { VISTA_PREVIA_PARAM } from '@/lib/evento-preview'
import {
  RESERVA_INCLUDE,
  TICKET_MAX_RETRIES,
  badRequest,
  createReservaBatchSchema,
  handleReservaError,
  nextTicketNumber,
  serializeReserva,
  ticketPrefixFromSlug,
  type ReservaRow,
} from '@/lib/reservas'

// POST /api/public/reservas/[slug] — landing pública (ej. /kit-200k), sin sesión.
// El negocio se resuelve por catalog_slug en vez de la sesión, y exige
// Business.reservas_enabled=true (el módulo debe estar habilitado explícitamente
// para este tenant — ver convención "MÓDULOS POR NEGOCIO" en CLAUDE.md).
//
// Pedido de N kits: crea N Reservas reales (una por kit, cada una con su
// propio ticket_number), todas dentro de una sola transacción (o se crean
// las N, o ninguna) y compartiendo un grupo_pedido (null si N=1 -- caso
// normal, sin agrupar nada). Un solo correo de confirmación lista todos los
// tickets del pedido. Las franelas sueltas (extras) son del PEDIDO, no de un
// kit en particular -- se guardan en la primera Reserva del grupo.
const slugSchema = z.string().regex(/^[a-z0-9-]{3,50}$/)

/** Prefijo del nombre en una reserva hecha con vista previa (la tabla no tiene campo de nota): se ve y se busca en el panel ("prueba"). */
const MARCA_PRUEBA = '[PRUEBA] '

async function esCorreoDeAdmin(businessId: number, correo: string): Promise<boolean> {
  const admin = await prisma.user.findFirst({ where: { business_id: businessId, role: { in: ['admin', 'super_admin'] }, is_active: true, email: correo }, select: { id: true } })
  return admin !== null
}

export async function POST(req: NextRequest, { params }: { params: { slug: string } }) {
  const parsedSlug = slugSchema.safeParse(params.slug)
  if (!parsedSlug.success) return NextResponse.json({ error: 'Slug inválido' }, { status: 400 })

  try {
    await reservaPublicLimiter.consume(getClientIp(req) ?? 'unknown')
  } catch {
    return NextResponse.json({ error: 'Demasiadas solicitudes, intenta más tarde' }, { status: 429 })
  }

  const business = await prisma.business.findFirst({
    where:  { catalog_slug: parsedSlug.data, active: true },
    select: { id: true, reservas_enabled: true, kit200k_config: true },
  })
  if (!business || !business.reservas_enabled) {
    return NextResponse.json({ error: 'Reservas no disponibles' }, { status: 404 })
  }

  // Kit apagado: solo se reserva con una vista previa firmada válida, y esa reserva queda marcada como PRUEBA (borrable, sin correo al cliente).
  const acceso = await kitAcceso(parsedSlug.data, req.nextUrl.searchParams.get(VISTA_PREVIA_PARAM) ?? undefined)
  if (acceso !== 'publico' && acceso !== 'previa') return NextResponse.json({ error: 'Reservas no disponibles' }, { status: 404 })
  const esPrueba = acceso === 'previa'

  try {
    let json: unknown
    try {
      json = await req.json()
    } catch {
      return NextResponse.json({ error: 'JSON inválido' }, { status: 400 })
    }
    const parsed = createReservaBatchSchema.safeParse(json)
    if (!parsed.success) return badRequest(parsed.error)
    const data = parsed.data

    // Franela del kit: un solo corte, que exista en config, con una talla de ese corte.
    const cortes = parseKitConfig(business.kit200k_config).franela_cortes
    for (let i = 0; i < data.kits.length; i++) {
      const mensaje = validateFranelaCorte(data.kits[i].componentes_tallas, cortes)
      if (mensaje) return NextResponse.json({ error: 'Kit ' + (i + 1) + ': ' + mensaje }, { status: 400 })
    }

    const kit = await prisma.product.findFirst({
      where: { id: data.kit_id, business_id: business.id, product_type: 'combo', active: true },
      select: {
        id:   true,
        name: true,
        collections: {
          select:  { collection: { select: { slug: true } } },
          orderBy: { collection_id: 'asc' },
          take:    1,
        },
      },
    })
    if (!kit) {
      return NextResponse.json({ error: 'Kit no encontrado' }, { status: 404 })
    }

    const prefix = ticketPrefixFromSlug(kit.collections[0]?.collection.slug)
    // La medalla es fija por kit (Corrección 2: Maillot+Franela+Medias+Medalla,
    // sin toggle ni condición) -- se agrega acá, no la manda el cliente. Antes
    // el nombre era un string fabricado ('Medalla Finalista') que ni siquiera
    // coincidía con el producto real ya linkeado al combo (ProductComponent).
    // Ahora sale de ese componente real -- localizado por palabra clave
    // estable ('Medalla', sin año) entre los componentes del kit, mismo
    // criterio que la Franela de showroom. Si el kit no tiene un componente
    // así (ej. kit sin medalla ese año), no se fabrica nada: el extra queda
    // fuera en vez de mostrar un nombre inventado.
    const medallaComponent = await prisma.productComponent.findFirst({
      where:  { parent_id: kit.id, component: { name: { contains: 'Medalla' } } },
      select: { component: { select: { name: true } } },
    })
    const medallaExtras = medallaComponent
      ? [{ nombre: medallaComponent.component.name, cantidad: 1, talla: null }]
      : []
    // Extras de un anónimo: solo catálogo de ESTE negocio; nombre y talla desde la base, nunca del body.
    const extrasResueltos = await resolverExtrasPublicos(business.id, data.extras)
    if (!extrasResueltos.ok) return NextResponse.json({ error: extrasResueltos.error }, { status: 400 })
    const sharedExtras = extrasResueltos.extras
    const grupoPedido = data.kits.length > 1 ? randomUUID() : null
    // Un solo código de retiro por pedido: una persona retira todos sus kits con un QR.
    const codigoRetiro = await codigoNuevo(business.id)

    let rows: ReservaRow[]
    try {
      rows = await prisma.$transaction(async tx => {
        const created: ReservaRow[] = []
        for (let kitIdx = 0; kitIdx < data.kits.length; kitIdx++) {
          const kitConfig = data.kits[kitIdx]
          let row: ReservaRow | null = null
          for (let attempt = 0; attempt < TICKET_MAX_RETRIES && !row; attempt++) {
            // Se refresca en cada intento (incluye lo ya creado en ESTA misma
            // transacción para los kits anteriores -- read-your-own-writes).
            const existing = await tx.reserva.findMany({
              where:  { business_id: business.id, ticket_number: { startsWith: `${prefix}-` } },
              select: { ticket_number: true },
            })
            const ticket = nextTicketNumber(prefix, existing.map(r => r.ticket_number))
            try {
              row = await tx.reserva.create({
                data: {
                  business_id:        business.id,
                  ticket_number:      ticket,
                  cliente_nombre:     esPrueba ? `${MARCA_PRUEBA}${data.cliente_nombre}`.slice(0, 120) : data.cliente_nombre,
                  cliente_telefono:   data.cliente_telefono?.replace(/[^\d+]/g, '') || null,
                  cliente_cedula:     data.cliente_cedula,
                  cliente_correo:     data.cliente_correo,
                  grupo_pedido:       grupoPedido,
                  codigo_retiro:      codigoRetiro,
                  codigo_retiro_hash: hashCodigo(business.id, codigoRetiro),
                  kit_id:             kit.id,
                  componentes_tallas: kitConfig.componentes_tallas,
                  cantidad:           1,
                  extras:             kitIdx === 0 ? [...medallaExtras, ...sharedExtras] : medallaExtras,
                },
                include: RESERVA_INCLUDE,
              })
            } catch (err) {
              if ((err as { code?: string }).code === 'P2002') continue
              throw err
            }
          }
          if (!row) throw new Error('NO_TICKET_AVAILABLE')
          created.push(row)
        }
        return created
      })
    } catch (err) {
      if (err instanceof Error && err.message === 'NO_TICKET_AVAILABLE') {
        return NextResponse.json({ error: 'No se pudo asignar un ticket, intenta de nuevo' }, { status: 409 })
      }
      throw err
    }

    // Correo con el resumen completo, totales y el QR de retiro. Nunca lanza: si el SMTP falla la reserva ya existe, queda
    // correo_estado='fallo' en cada fila y el panel ofrece "Reenviar correo".
    // Prueba: el correo solo sale si el email es el de un admin del negocio (nunca a un cliente real).
    if (!esPrueba || await esCorreoDeAdmin(business.id, data.cliente_correo)) await enviarCorreoReserva(business.id, rows)
    const [pedido, registradas] = await Promise.all([
      resumenPedido(business.id, rows),
      prisma.reserva.findMany({ where: { id: { in: rows.map(r => r.id) }, business_id: business.id }, include: RESERVA_INCLUDE, orderBy: { id: 'asc' } }),
    ])

    // correo_error puede traer detalles del servidor SMTP: no sale al público.
    return NextResponse.json({
      ok: true,
      reservas: registradas.map(r => ({ ...serializeReserva(r), correo_error: null })),
      codigo_retiro: codigoRetiro,
      correo_estado: registradas[0]?.correo_estado ?? null,
      pedido,
    }, { status: 201 })
  } catch (err) {
    if (err instanceof z.ZodError) return badRequest(err)
    return handleReservaError(err, 'POST /api/public/reservas/[slug]')
  }
}
