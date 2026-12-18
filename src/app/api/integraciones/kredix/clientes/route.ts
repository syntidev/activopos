import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { checkCedula } from '@/lib/cedula'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { kredixFetch } from '@/lib/kredix/http'
import { parseKredixCliente, parseListaClientes, vincularClienteLocal } from '@/lib/kredix/clientes'

const Schema = z.strictObject({
  nombre: z.string().trim().min(2).max(120),
  cedula: z.string().trim().max(20).optional(),
  telefono: z.string().trim().max(20).optional(),
  confirmar_nuevo: z.boolean().optional(),
  /** Cliente local a vincular con el creado (opcional; si no, se busca por cédula o se crea). */
  client_id: z.number().int().positive().optional(),
})

/** «Crear en Kredix»: nombre + cédula o teléfono. 409 posibles_duplicados → la UI muestra candidatos o reenvía con confirmar_nuevo. */
export async function POST(req: NextRequest) {
  try {
    const a = await requireKredixAccess({ cajero: true })
    if (a instanceof NextResponse) return a
    const body = Schema.parse(await req.json())
    const cedula = body.cedula ? checkCedula(body.cedula, null) : null
    if (cedula && !cedula.ok) return NextResponse.json({ error: cedula.message, field: 'cedula' }, { status: 422 })
    const telefono = body.telefono?.replace(/[^\d+]/g, '') || undefined
    if (!cedula?.value && !telefono) return NextResponse.json({ error: 'Indica la cédula o el teléfono.', code: 'faltan_datos' }, { status: 422 })

    const r = await kredixFetch(a.session.businessId, 'POST', '/clientes', {
      nombre: body.nombre, ...(cedula?.value ? { cedula: cedula.value } : {}), ...(telefono ? { telefono } : {}),
      ...(body.confirmar_nuevo ? { confirmar_nuevo: true } : {}),
    })
    if (r.status === 409) {
      const d = typeof r.data === 'object' && r.data !== null ? r.data as Record<string, unknown> : {}
      return NextResponse.json({ error: 'posibles_duplicados', mensaje: r.ok ? '' : r.mensaje, candidatos: parseListaClientes(d.candidatos) }, { status: 409 })
    }
    if (!r.ok) return NextResponse.json({ error: r.mensaje, code: r.error }, { status: r.red ? 503 : r.status })
    const kc = parseKredixCliente(r.data)
    if (!kc) return NextResponse.json({ error: 'Respuesta de Kredix inválida.' }, { status: 502 })
    const local = await vincularClienteLocal(a.session.businessId, kc, body.client_id)
    if (!local) return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 404 })
    return NextResponse.json({ ok: true, kredix: kc, cliente: local }, { status: r.status === 201 ? 201 : 200 })
  } catch (e) { return respuestaError(e) }
}
