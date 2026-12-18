/**
 * Kredix SIMULADO para las pruebas del puente (contrato v1, claude/CONTRATO_Puente_Kredix_ActivoPOS.md). No es Kredix: es un servidor
 * HTTP local en memoria que implementa los endpoints y VERIFICA la firma HMAC igual que lo hará Kredix:
 *   X-AP-Signature = hex(HMAC_SHA256(secret, ts + "\n" + METHOD + "\n" + path_con_query + "\n" + sha256_hex(body))), ventana ±300 s,
 *   comparación en tiempo constante y solo los business_id permitidos.
 * Control desde la spec: `caido` (corta la conexión), y el registro de lo recibido (ventas, eventos, firmas verificadas).
 */
import http from 'http'
import { createHash, createHmac, timingSafeEqual } from 'crypto'

const PREFIJO = '/api/activopos/v1'

export interface ClienteSim { id: number; nombre: string; cedula: string | null; telefono: string | null; saldo_usd: number; en_mora: boolean; dias_sin_pagar: number | null; creditos_activos: number; ficha_completa: boolean; fusionado_en?: number }

export interface KredixSimulado {
  url: string
  caido: boolean
  clientes: ClienteSim[]
  ventas: Map<string, { body: Record<string, unknown>; respuesta: Record<string, unknown>; veces: number }>
  eventos: Map<string, { ref: string; body: Record<string, unknown>; veces: number }>
  firmasOk: number
  firmasMal: number
  cerrar(): Promise<void>
}

const soloDigitos = (s: string | null | undefined): string => (s ?? '').replace(/\D/g, '')
const normCedula = (s: string | null | undefined): string => {
  const c = (s ?? '').toUpperCase().replace(/[\s.\-_]/g, '')
  return /^\d+$/.test(c) ? `V${c}` : c
}

export async function iniciarKredixSimulado(opts: { port: number; secret: string; businessIds: number[] }): Promise<KredixSimulado> {
  const sim: KredixSimulado = {
    url: `http://127.0.0.1:${opts.port}`, caido: false, clientes: [], ventas: new Map(), eventos: new Map(), firmasOk: 0, firmasMal: 0,
    cerrar: async () => { await new Promise<void>(r => server.close(() => r())) },
  }
  let siguienteCompra = 9000

  const publico = (c: ClienteSim, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: c.id, nombre: c.nombre, cedula: c.cedula, telefono: c.telefono, saldo_usd: c.saldo_usd, en_mora: c.en_mora,
    dias_sin_pagar: c.dias_sin_pagar, creditos_activos: c.creditos_activos, ficha_completa: c.ficha_completa, ...extra,
  })

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c as Buffer))
    req.on('end', () => {
      if (sim.caido) { req.socket.destroy(); return }
      const raw = Buffer.concat(chunks).toString('utf8')
      const send = (status: number, data: unknown): void => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
      const pathQ = req.url ?? '/'
      const method = req.method ?? 'GET'

      // ── Firma ──
      const ts = String(req.headers['x-ap-timestamp'] ?? '')
      const firma = String(req.headers['x-ap-signature'] ?? '')
      const negocio = Number(req.headers['x-ap-business'])
      const esperado = createHmac('sha256', opts.secret).update(`${ts}\n${method}\n${pathQ}\n${createHash('sha256').update(raw).digest('hex')}`).digest('hex')
      const a = Buffer.from(firma), b = Buffer.from(esperado)
      if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300 || a.length !== b.length || !timingSafeEqual(a, b)) {
        sim.firmasMal++
        send(401, { error: 'firma_invalida', mensaje: 'Firma inválida' }); return
      }
      if (!opts.businessIds.includes(negocio)) { send(403, { error: 'negocio_no_permitido', mensaje: 'Negocio no permitido' }); return }
      sim.firmasOk++

      const url = new URL(pathQ, 'http://x')
      const ruta = url.pathname.startsWith(PREFIJO) ? url.pathname.slice(PREFIJO.length) : ''
      let body: Record<string, unknown> = {}
      try { body = raw ? JSON.parse(raw) as Record<string, unknown> : {} } catch { send(400, { error: 'json', mensaje: 'JSON inválido' }); return }
      const vivo = (id: number): ClienteSim | undefined => {
        let c = sim.clientes.find(x => x.id === id)
        while (c?.fusionado_en) c = sim.clientes.find(x => x.id === c!.fusionado_en)
        return c
      }

      if (method === 'GET' && ruta === '/reglas-credito') {
        send(200, { frecuencias: ['semanal', 'quincenal', 'mensual'], modalidades: ['divisa', 'bcv'], plazos: [
          { monto_desde_usd: 0, monto_hasta_usd: 300, plazo_meses: 2, frecuencia: 'quincenal' },
          { monto_desde_usd: 300, monto_hasta_usd: null, plazo_meses: 4, frecuencia: 'quincenal' },
        ] }); return
      }
      if (method === 'GET' && ruta === '/clientes/buscar') {
        const q = (url.searchParams.get('q') ?? '').toLowerCase()
        const tokens = q.split(/\s+/).filter(Boolean)
        const lista = sim.clientes.filter(c => !c.fusionado_en && tokens.every(t =>
          c.nombre.toLowerCase().includes(t) || (soloDigitos(t).length >= 3 && (soloDigitos(c.cedula).includes(soloDigitos(t)) || soloDigitos(c.telefono).includes(soloDigitos(t))))))
        send(200, lista.slice(0, 20).map(c => publico(c))); return
      }
      const mCli = /^\/clientes\/(\d+)$/.exec(ruta)
      if (method === 'GET' && mCli) {
        const pedido = Number(mCli[1])
        const c = vivo(pedido)
        if (!c) { send(404, { error: 'no_encontrado', mensaje: 'Cliente no encontrado' }); return }
        send(200, publico(c, c.id !== pedido ? { fusionado_desde: pedido } : {})); return
      }
      if (method === 'POST' && ruta === '/clientes') {
        const nombre = String(body.nombre ?? '').trim()
        const cedula = typeof body.cedula === 'string' ? body.cedula : null
        const telefono = typeof body.telefono === 'string' ? body.telefono : null
        if (!nombre || (!cedula && !telefono)) { send(422, { error: 'faltan_datos', mensaje: 'Falta cédula o teléfono' }); return }
        const porCedula = cedula ? sim.clientes.find(c => !c.fusionado_en && normCedula(c.cedula) === normCedula(cedula)) : undefined
        if (porCedula) { send(200, publico(porCedula, { ya_existia: true })); return }
        if (body.confirmar_nuevo !== true) {
          const candidatos = sim.clientes.filter(c => !c.fusionado_en && (
            (telefono && soloDigitos(c.telefono).slice(-10) === soloDigitos(telefono).slice(-10)) || c.nombre.toLowerCase() === nombre.toLowerCase()))
          if (candidatos.length > 0) { send(409, { error: 'posibles_duplicados', mensaje: 'Hay clientes parecidos', candidatos: candidatos.map(c => publico(c)) }); return }
        }
        const nuevo: ClienteSim = { id: Math.max(499, ...sim.clientes.map(c => c.id)) + 1, nombre, cedula, telefono, saldo_usd: 0, en_mora: false, dias_sin_pagar: null, creditos_activos: 0, ficha_completa: Boolean(cedula && telefono) }
        sim.clientes.push(nuevo)
        send(201, publico(nuevo)); return
      }
      if (method === 'POST' && ruta === '/ventas') {
        const ref = String(body.referencia_externa ?? '')
        const previa = sim.ventas.get(ref)
        if (previa) { previa.veces++; send(200, { ...previa.respuesta, ya_recibida: true }); return }
        const cli = vivo(Number(body.cliente_id))
        if (!ref || !cli) { send(422, { error: 'datos_invalidos', mensaje: 'Cliente o referencia inválidos' }); return }
        if (body.tipo === 'credito' && (!body.plazo_meses || !body.frecuencia_pago)) { send(422, { error: 'datos_invalidos', mensaje: 'Falta plazo o frecuencia' }); return }
        const productos = Array.isArray(body.productos) ? body.productos as Record<string, unknown>[] : []
        let pendientes = 0
        for (const p of productos) if (p.lleva_serial === true) pendientes += Math.max(0, Number(p.cantidad) - (Array.isArray(p.seriales) ? p.seriales.length : 0))
        const respuesta = { compra_id: siguienteCompra++, movimiento_ids: [siguienteCompra * 10], cliente_id: cli.id, seriales_pendientes: pendientes, avisos: [], url: `https://kredix.example.test/clientes/${cli.id}` }
        sim.ventas.set(ref, { body, respuesta, veces: 1 })
        if (body.tipo === 'credito') { cli.creditos_activos++; cli.saldo_usd += productos.reduce((s, p) => s + Number(p.precio_unitario_usd) * Number(p.cantidad), 0) - Number((body.inicial as Record<string, unknown> | undefined)?.monto_usd ?? 0) }
        send(201, respuesta); return
      }
      const mEv = /^\/ventas\/([^/]+)\/eventos$/.exec(ruta)
      if (method === 'POST' && mEv) {
        const ref = decodeURIComponent(mEv[1])
        if (!sim.ventas.has(ref)) { send(404, { error: 'venta_no_encontrada', mensaje: 'Venta no encontrada' }); return }
        const id = String(body.evento_id ?? '')
        const previo = sim.eventos.get(id)
        if (previo) previo.veces++
        else sim.eventos.set(id, { ref, body, veces: 1 })
        send(202, { ok: true, evento_id: id }); return
      }
      send(404, { error: 'ruta', mensaje: `Sin ruta ${method} ${ruta}` })
    })
  })
  await new Promise<void>(r => server.listen(opts.port, '127.0.0.1', () => r()))
  return sim
}
