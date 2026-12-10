import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { mkdir, writeFile } from 'fs/promises'
import { join } from 'path'
import sharp from 'sharp'
import { EventoError, handleEventoError, parseId, requireEvento } from '@/lib/evento-admin'
import { getPatrocinio } from '@/lib/patrocinios'
import { uploadLimiter } from '@/lib/rate-limit'

interface Ctx { params: { eventoId: string; patrocinioId: string } }

const MAX_BYTES = 2 * 1024 * 1024
/** Sin SVG: puede traer script (ADR-6). El formato se lee de los bytes, no del nombre. */
const FORMATOS = new Set(['jpeg', 'png', 'webp'])

export async function POST(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    try {
      await uploadLimiter.consume(`${session.businessId}:${session.userId}`)
    } catch {
      return NextResponse.json({ error: 'Demasiadas solicitudes' }, { status: 429 })
    }
    const p = await getPatrocinio(db, evento.id, parseId(params.patrocinioId))

    const file = (await req.formData()).get('file')
    if (!(file instanceof Blob)) throw new EventoError(400, 'Archivo requerido')
    if (file.size > MAX_BYTES) throw new EventoError(400, 'El logo no puede superar 2 MB')

    const buffer = Buffer.from(await file.arrayBuffer())
    let webp: Buffer
    try {
      const meta = await sharp(buffer).metadata()
      if (!meta.format || !FORMATOS.has(meta.format)) throw new Error('formato')
      webp = await sharp(buffer).rotate().resize(800, 800, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 90 }).toBuffer()
    } catch {
      throw new EventoError(400, 'Solo se aceptan PNG, JPG o WebP')
    }

    const nombre = `${randomUUID()}.webp`
    const carpeta = join(process.cwd(), 'storage', 'tenants', String(session.businessId), 'evento')
    await mkdir(carpeta, { recursive: true, mode: 0o755 })
    await writeFile(join(carpeta, nombre), webp)

    const logo_path = `/storage/tenants/${session.businessId}/evento/${nombre}`
    await db.patrocinio.update({ where: { id: p.id }, data: { logo_path, sin_logo: false } })
    return NextResponse.json({ ok: true, logo_path }, { status: 201 })
  } catch (err) {
    return handleEventoError(err, 'POST logo')
  }
}
