import { NextResponse } from 'next/server'
import { loadEvento } from '@/lib/evento'
import { EventoError, handleEventoError, solicitudSchema } from '@/lib/evento-admin'
import { MAX_LOGO_BYTES, borrarLogo, convertirLogo, guardarLogo } from '@/lib/evento-logo'
import { TX_CON_BLOQUEO, activosDeNivel, exigirCupo, precioPactado, sincronizarActivos } from '@/lib/patrocinios'
import { numeroSolicitud } from '@/lib/patrocinios-reglas'
import { getTenantPrisma } from '@/lib/prisma-tenant'
import { catalogLimiter, getClientIp, patrocinioSolicitudLimiter } from '@/lib/rate-limit'
import { whatsappUrl } from '@/lib/whatsapp-message'

export const dynamic = 'force-dynamic'

/** Campo trampa: invisible en el formulario; solo un robot lo llena. */
const TRAMPA = 'website'
/** Logo más los campos de texto. */
const MAX_CUERPO = MAX_LOGO_BYTES + 64 * 1024

const muchas = () => NextResponse.json({ error: 'Demasiadas solicitudes. Intenta en un rato.' }, { status: 429 })

/** Campos de texto no vacíos del multipart. */
function campos(form: FormData): Record<string, string> {
  const texto: Record<string, string> = {}
  form.forEach((valor, clave) => {
    if (clave !== 'logo' && clave !== TRAMPA && typeof valor === 'string' && valor.trim()) texto[clave] = valor
  })
  return texto
}

/** Solicitud pública "Sé patrocinante": queda en `solicitud` hasta que el admin apruebe. */
export async function POST(req: Request, { params }: { params: { slug: string } }) {
  const ip = getClientIp(req)
  try {
    await catalogLimiter.consume(ip)
  } catch {
    return muchas()
  }
  try {
    const evento = await loadEvento(params.slug)
    if (!evento) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })

    if (Number(req.headers.get('content-length') ?? 0) > MAX_CUERPO) throw new EventoError(422, 'El logo no puede superar 2 MB')
    const form = await req.formData().catch(() => null)
    if (!form) throw new EventoError(400, 'Envía el formulario completo')
    if (String(form.get(TRAMPA) ?? '').trim()) return NextResponse.json({ ok: true })

    const d = solicitudSchema.parse(campos(form))
    try {
      await patrocinioSolicitudLimiter.consume(ip)
    } catch {
      return muchas()
    }

    const archivo = form.get('logo')
    let webp: Buffer | null = null
    if (!d.sin_logo && archivo instanceof Blob && archivo.size > 0) {
      if (archivo.size > MAX_LOGO_BYTES) throw new EventoError(422, 'El logo no puede superar 2 MB')
      webp = await convertirLogo(archivo)
      if (!webp) throw new EventoError(422, 'El logo debe ser PNG, JPG o WebP')
    }

    const db = getTenantPrisma(evento.businessId)
    const logo_path = webp ? await guardarLogo(evento.businessId, webp) : null
    let creado: { id: number; nivel: string }
    try {
      creado = await db.$transaction(async tx => {
        const nivel = await tx.patrocinioNivel.findFirst({ where: { id: d.nivel_id, evento_id: evento.eventoId } })
        if (!nivel) throw new EventoError(422, 'Ese paquete no existe')
        if (d.frase && nivel.tamano !== 'grande') throw new EventoError(422, 'La frase solo va en el paquete grande')
        const precio = await precioPactado(tx, nivel.id, d.modalidad, undefined)
        const activos = await activosDeNivel(tx, evento.eventoId, nivel.id)
        // Aquí "sin cupo" es un choque con lo ya vendido: 409.
        await exigirCupo(tx, evento.eventoId, nivel.id, activos).catch((err: unknown) => {
          throw err instanceof EventoError ? new EventoError(409, err.message) : err
        })
        const p = await tx.patrocinio.create({
          data: {
            business_id: evento.businessId, evento_id: evento.eventoId, nivel_id: nivel.id, estado: 'solicitud',
            empresa: d.empresa, contacto_nombre: d.contacto, telefono: d.whatsapp, email: d.correo, rif: d.rif ?? null,
            url_destino: d.url_destino ?? null, frase: d.frase ?? null, modalidad: d.modalidad, precio_usd: precio,
            logo_path, sin_logo: logo_path === null, pide_diseno: d.pide_diseno ?? false,
          },
        })
        // Los activos del paquete quedan anotados: no ocupan cupo hasta aprobar.
        await sincronizarActivos(tx, evento.businessId, p.id, activos)
        return { id: p.id, nivel: nivel.nombre }
      }, TX_CON_BLOQUEO)
    } catch (err) {
      if (logo_path) await borrarLogo(logo_path)
      throw err
    }

    const numero = numeroSolicitud(creado.id)
    return NextResponse.json({
      ok:           true,
      numero,
      nivel:        creado.nivel,
      datos_pago:   evento.datosPago,
      whatsapp_url: whatsappUrl(evento.telefono, `Hola, envié la solicitud ${numero} para ${creado.nivel} del 200K`),
    }, { status: 201 })
  } catch (err) {
    return handleEventoError(err, 'POST solicitud de patrocinio')
  }
}
