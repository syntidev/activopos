import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { EventoError, handleEventoError, requireEvento } from '@/lib/evento-admin'
import { IMAGENES_EVENTO, parseImagenesEvento } from '@/lib/evento'
import { MAX_IMAGEN_SITIO_BYTES, borrarImagenSitio, convertirImagenSitio, guardarImagenSitio } from '@/lib/evento-logo'
import { uploadLimiter } from '@/lib/rate-limit'

interface Ctx { params: { eventoId: string } }

const tipoSchema = z.enum(IMAGENES_EVENTO)

/** Quita un archivo viejo sin tumbar la petición: si ya no existe, no importa. */
const olvidar = (ruta: string | undefined): void => { if (ruta) void borrarImagenSitio(ruta) }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { evento } = await requireEvento(params.eventoId)
    return NextResponse.json({ ok: true, imagenes: parseImagenesEvento(evento.imagenes) })
  } catch (err) {
    return handleEventoError(err, 'GET imagenes')
  }
}

/** Sube la foto de un espacio del sitio (portada, kit, detalle del kit) como WebP. Reemplaza la anterior. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    try {
      await uploadLimiter.consume(`${session.businessId}:${session.userId}`)
    } catch {
      return NextResponse.json({ error: 'Demasiadas solicitudes' }, { status: 429 })
    }
    const form = await req.formData()
    const tipo = tipoSchema.safeParse(form.get('tipo'))
    if (!tipo.success) throw new EventoError(400, 'Espacio de imagen inválido')
    const file = form.get('file')
    if (!(file instanceof Blob)) throw new EventoError(400, 'Archivo requerido')
    if (file.size > MAX_IMAGEN_SITIO_BYTES) throw new EventoError(400, 'La imagen no puede superar 6 MB')
    const webp = await convertirImagenSitio(file)
    if (!webp) throw new EventoError(400, 'Solo se aceptan PNG, JPG o WebP')

    const ruta = await guardarImagenSitio(session.businessId, webp)
    const previas = parseImagenesEvento(evento.imagenes)
    const imagenes = { ...previas, [tipo.data]: ruta }
    await db.evento.update({ where: { id: evento.id }, data: { imagenes } })
    olvidar(previas[tipo.data])
    return NextResponse.json({ ok: true, imagenes }, { status: 201 })
  } catch (err) {
    return handleEventoError(err, 'POST imagenes')
  }
}

/** Quita la foto de un espacio: vuelve el "Muy pronto". ?tipo=portada|kit|kit_detalle */
export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const tipo = tipoSchema.safeParse(new URL(req.url).searchParams.get('tipo'))
    if (!tipo.success) throw new EventoError(400, 'Espacio de imagen inválido')
    const previas = parseImagenesEvento(evento.imagenes)
    const { [tipo.data]: quitada, ...resto } = previas
    await db.evento.update({ where: { id: evento.id }, data: { imagenes: Object.keys(resto).length ? resto : Prisma.DbNull } })
    olvidar(quitada)
    return NextResponse.json({ ok: true, imagenes: resto })
  } catch (err) {
    return handleEventoError(err, 'DELETE imagenes')
  }
}
