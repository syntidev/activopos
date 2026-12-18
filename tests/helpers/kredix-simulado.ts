/**
 * Kredix SIMULADO para las pruebas del puente (contrato v1.1). No es Kredix: es un servidor HTTP local en memoria que copia las
 * RESPUESTAS REALES de syntidev/kredix `app/Http/Controllers/Api/ActivoPosController.php` (rama integracion/2026-12-18e, fca24a2):
 * `{ clientes: [...] }`, `plazos_por_monto`, 409 `posibles_duplicados` con `candidatos`, 422 `datos_invalidos` con `campos`,
 * 422 `inicial_invalida`, total = Σ cantidad × precio_unitario (cada línea redondeada a centavos, como `monto` decimal(12,2)),
 * seriales tolerantes (vacíos/repetidos → pendientes + avisos). Y VERIFICA la firma HMAC igual que FirmaActivoPos:
 *   X-AP-Signature = hex(HMAC_SHA256(secret, ts + "\n" + METHOD + "\n" + path_con_query + "\n" + sha256_hex(body))), ventana ±300 s,
 *   comparación en tiempo constante y solo los business_id permitidos.
 * Adenda v1.2 (venta financiada con plan): `plan: { numero_cuotas 1–36, porcentaje_mora 0–100 }` solo con tipo=credito (con contado →
 * 422 `plan_invalido`); responde `plan: { plan_id, cuotas: [{ numero, monto_usd, vence }] }` con el reparto de
 * PlanFinanciamiento::repartirCuotas (piso a centavos, la última absorbe) y vence = fecha + DIAS_POR_FRECUENCIA × número.
 * `GET /reglas-credito` agrega `plan: { cuotas_max: 36 }`. Copia escrita aparte (no importa src/) para no probar el código contra sí mismo.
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
  /** GET /reglas-credito (forma real de Kredix). La spec puede cambiar los tramos. */
  reglas: { frecuencias: string[]; modalidades: string[]; metodos_inicial: string[]; plazos_por_monto: { monto_min: number; monto_max: number; plazo_min_meses: number; plazo_max_meses: number; requiere_abono: boolean }[]; plan?: { cuotas_max: number } }
  /** Seriales ya vigentes en Kredix (para los avisos de repetido). */
  serialesVigentes: Set<string>
  cerrar(): Promise<void>
}

/** Lo que Kredix guardaría de una venta: total (Σ montos por línea) y deuda = total − inicial (crédito). */
export function deudaKredix(body: Record<string, unknown>): { total: number; inicial: number; deuda: number } {
  const productos = Array.isArray(body.productos) ? body.productos as Record<string, unknown>[] : []
  const total = Math.round(productos.reduce((s, p) => s + Math.round(Number(p.cantidad) * Number(p.precio_unitario_usd) * 100) / 100, 0) * 100) / 100
  const inicial = body.tipo === 'credito' ? Math.round(Number((body.inicial as Record<string, unknown> | undefined)?.monto_usd ?? 0) * 100) / 100 : total
  return { total, inicial, deuda: Math.round((total - inicial) * 100) / 100 }
}

/** Kredix PlanFinanciamiento::repartirCuotas (PHP floor/round con los mismos flotantes IEEE). */
function repartirCuotasKredix(monto: number, n: number): number[] {
  const base = Math.floor((monto / n) * 100) / 100
  let acumulado = 0
  const out: number[] = []
  for (let i = 1; i <= n; i++) {
    const m = i === n ? Math.round((monto - acumulado) * 100) / 100 : base
    acumulado += m
    out.push(m)
  }
  return out
}
const DIAS_KREDIX: Record<string, number> = { semanal: 7, quincenal: 15, mensual: 30 }
const masDias = (fecha: string, dias: number): string => {
  const [y, m, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10)
}

const soloDigitos = (s: string | null | undefined): string => (s ?? '').replace(/\D/g, '')
const normCedula = (s: string | null | undefined): string => {
  const c = (s ?? '').toUpperCase().replace(/[\s.\-_]/g, '')
  return /^\d+$/.test(c) ? `V${c}` : c
}

export async function iniciarKredixSimulado(opts: { port: number; secret: string; businessIds: number[] }): Promise<KredixSimulado> {
  const sim: KredixSimulado = {
    url: `http://127.0.0.1:${opts.port}`, caido: false, clientes: [], ventas: new Map(), eventos: new Map(), firmasOk: 0, firmasMal: 0,
    reglas: {
      frecuencias: ['semanal', 'quincenal', 'mensual'], modalidades: ['divisa', 'bcv'],
      metodos_inicial: ['efectivo', 'zelle', 'binance', 'transferencia', 'pago_movil', 'punto_venta'],
      plazos_por_monto: [
        { monto_min: 0, monto_max: 299.99, plazo_min_meses: 1, plazo_max_meses: 2, requiere_abono: false },
        { monto_min: 300, monto_max: 999999, plazo_min_meses: 2, plazo_max_meses: 4, requiere_abono: false },
      ],
      plan: { cuotas_max: 36 },
    },
    serialesVigentes: new Set(),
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

      const error = (status: number, codigo: string, mensaje: string): void => send(status, { error: codigo, mensaje })
      const invalido = (mensaje: string, campos: Record<string, string[]>): void => send(422, { error: 'datos_invalidos', mensaje, campos })

      if (method === 'GET' && ruta === '/reglas-credito') { send(200, sim.reglas); return }
      if (method === 'GET' && ruta === '/clientes/buscar') {
        const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
        if (q.length < 2) { error(422, 'faltan_datos', 'Escribe al menos 2 letras o números para buscar.'); return }
        const tokens = q.split(/\s+/).filter(Boolean)
        const lista = sim.clientes.filter(c => !c.fusionado_en && tokens.every(t =>
          c.nombre.toLowerCase().includes(t) || (soloDigitos(t).length >= 3 && (soloDigitos(c.cedula).includes(soloDigitos(t)) || soloDigitos(c.telefono).includes(soloDigitos(t))))))
        send(200, { clientes: lista.slice(0, 20).map(c => publico(c)) }); return
      }
      const mCli = /^\/clientes\/(\d+)$/.exec(ruta)
      if (method === 'GET' && mCli) {
        const pedido = Number(mCli[1])
        const c = vivo(pedido)
        if (!c) { error(404, 'cliente_no_encontrado', 'Ese cliente no existe en Kredix.'); return }
        send(200, publico(c, c.id !== pedido ? { fusionado_desde: pedido } : {})); return
      }
      if (method === 'POST' && ruta === '/clientes') {
        const nombre = String(body.nombre ?? '').trim()
        const cedula = typeof body.cedula === 'string' && body.cedula.trim() ? body.cedula : null
        const telefono = typeof body.telefono === 'string' && body.telefono.trim() ? body.telefono : null
        if (!nombre) { invalido('El nombre es obligatorio.', { nombre: ['El nombre es obligatorio.'] }); return }
        if (!cedula && !telefono) { error(422, 'faltan_datos', 'Indica la cédula o el teléfono del cliente.'); return }
        const porCedula = cedula ? sim.clientes.find(c => !c.fusionado_en && normCedula(c.cedula) === normCedula(cedula)) : undefined
        if (porCedula) { send(200, publico(porCedula, { ya_existia: true })); return }
        if (body.confirmar_nuevo !== true) {
          const candidatos = sim.clientes.filter(c => !c.fusionado_en && (
            (telefono && soloDigitos(c.telefono).slice(-10) === soloDigitos(telefono).slice(-10)) || c.nombre.toLowerCase() === nombre.toLowerCase()))
          if (candidatos.length > 0) {
            send(409, { error: 'posibles_duplicados', mensaje: 'Ya hay clientes parecidos en Kredix. Revisa si es alguno de ellos; si es otra persona, confirma que es nuevo.', candidatos: candidatos.map(c => publico(c)) }); return
          }
        }
        const nuevo: ClienteSim = { id: Math.max(499, ...sim.clientes.map(c => c.id)) + 1, nombre: nombre.toUpperCase(), cedula: cedula ? normCedula(cedula) : null, telefono, saldo_usd: 0, en_mora: false, dias_sin_pagar: null, creditos_activos: 0, ficha_completa: Boolean(cedula && telefono) }
        sim.clientes.push(nuevo)
        send(201, publico(nuevo, { ya_existia: false })); return
      }
      if (method === 'POST' && ruta === '/ventas') {
        const ref = String(body.referencia_externa ?? '')
        const previa = sim.ventas.get(ref)
        if (previa) { previa.veces++; send(200, { ...previa.respuesta, ya_recibida: true }); return }
        const esCredito = body.tipo === 'credito'
        const productos = Array.isArray(body.productos) ? body.productos as Record<string, unknown>[] : []
        // Mismas reglas del Validator de ActivoPosController::venta
        if (!/^[A-Za-z0-9:_\-.]{1,120}$/.test(ref)) { invalido('referencia_externa inválida', { referencia_externa: ['formato'] }); return }
        if (productos.length < 1 || productos.length > 50) { invalido('La venta no trae productos.', { productos: ['min 1, max 50'] }); return }
        for (const [i, p] of productos.entries()) {
          if (!(Number(p.cantidad) >= 0.01)) { invalido('Cantidad inválida.', { [`productos.${i}.cantidad`]: ['min 0.01'] }); return }
          if (!(Number(p.precio_unitario_usd) >= 0.01)) { invalido('Precio inválido.', { [`productos.${i}.precio_unitario_usd`]: ['min 0.01'] }); return }
        }
        // Adenda v1.2: plan solo con crédito y con las reglas del formulario web.
        const plan = body.plan as Record<string, unknown> | undefined
        if (plan !== undefined && plan !== null) {
          if (!esCredito) { error(422, 'plan_invalido', 'Solo una venta a crédito puede llevar plan de financiamiento.'); return }
          const nc = Number(plan.numero_cuotas), pm = Number(plan.porcentaje_mora)
          const max = sim.reglas.plan?.cuotas_max ?? 36
          if (!Number.isInteger(nc) || nc < 1 || nc > max) { const m = `El número de cuotas debe ser un entero entre 1 y ${max}.`; send(422, { error: 'plan_invalido', mensaje: m, campos: { 'plan.numero_cuotas': [m] } }); return }
          if (!Number.isFinite(pm) || pm < 0 || pm > 100) { const m = 'El porcentaje de mora debe estar entre 0 y 100.'; send(422, { error: 'plan_invalido', mensaje: m, campos: { 'plan.porcentaje_mora': [m] } }); return }
        }
        if (esCredito && (!body.plazo_meses || !body.frecuencia_pago)) { invalido(!body.plazo_meses ? 'Falta el plazo del crédito.' : 'Falta la frecuencia de pago del crédito.', { plazo_meses: ['required'] }); return }
        const ini = body.inicial as Record<string, unknown> | undefined
        if (esCredito && ini && Number(ini.monto_usd ?? 0) > 0 && !sim.reglas.metodos_inicial.includes(String(ini.metodo ?? ''))) { invalido('Falta el método de pago de la inicial.', { 'inicial.metodo': ['required'] }); return }
        const cli = vivo(Number(body.cliente_id))
        if (!cli) { error(422, 'cliente_no_encontrado', 'El cliente de esta venta no existe en Kredix.'); return }
        for (const [i, p] of productos.entries()) {
          if (p.lleva_serial === true && !Number.isInteger(Number(p.cantidad))) { invalido('Un artículo con serial se vende por unidades enteras.', { [`productos.${i}.cantidad`]: ['unidades enteras'] }); return }
        }
        const { total, inicial, deuda } = deudaKredix(body)
        if (esCredito && inicial >= total) { error(422, 'inicial_invalida', `La inicial (${inicial.toFixed(2)}) debe ser menor al total (${total.toFixed(2)}). Si se pagó completa, envía la venta como contado.`); return }
        // Seriales tolerantes (RegistrarCompra::depurarSeriales): vacíos/repetidos/vigentes → pendientes + avisos
        const avisos: string[] = []
        const vistos = new Set<string>()
        let pendientes = 0
        for (const p of productos) {
          if (p.lleva_serial !== true) continue
          const unidades = Number(p.cantidad)
          let validos = 0
          for (const raw of Array.isArray(p.seriales) ? p.seriales as unknown[] : []) {
            const s = String(raw ?? '').trim().toUpperCase()
            if (!s) continue
            if (vistos.has(s)) { avisos.push(`El serial ${s} viene repetido en esta venta.`); continue }
            vistos.add(s)
            if (sim.serialesVigentes.has(s)) { avisos.push(`El serial ${s} ya está registrado en otra venta de Kredix.`); continue }
            if (validos >= unidades) { avisos.push(`El serial ${s} sobra.`); continue }
            validos++
          }
          pendientes += unidades - validos
        }
        for (const s of Array.from(vistos)) sim.serialesVigentes.add(s)
        if (pendientes > 0) avisos.push(`${pendientes} unidad(es) quedaron pendientes de serial en Kredix.`)
        const respuesta: Record<string, unknown> = { compra_id: siguienteCompra++, movimiento_ids: [siguienteCompra * 10], cliente_id: cli.id, seriales_pendientes: pendientes, avisos, url: `https://kredix.example.test/clientes/${cli.id}` }
        if (esCredito && plan) {
          const dias = DIAS_KREDIX[String(body.frecuencia_pago)] ?? 30
          respuesta.plan = {
            plan_id: siguienteCompra + 70000,
            cuotas: repartirCuotasKredix(deuda, Number(plan.numero_cuotas)).map((m, i) => ({ numero: i + 1, monto_usd: m, vence: masDias(String(body.fecha), dias * (i + 1)) })),
          }
        }
        sim.ventas.set(ref, { body, respuesta, veces: 1 })
        if (esCredito) { cli.creditos_activos++; cli.saldo_usd = Math.round((cli.saldo_usd + deuda) * 100) / 100 }
        send(201, { ...respuesta, ya_recibida: false }); return
      }
      const mEv = /^\/ventas\/([^/]+)\/eventos$/.exec(ruta)
      if (method === 'POST' && mEv) {
        const ref = decodeURIComponent(mEv[1])
        if (!sim.ventas.has(ref)) { error(404, 'venta_no_encontrada', 'Kredix no tiene esa venta.'); return }
        const id = String(body.evento_id ?? '')
        const previo = sim.eventos.get(id)
        if (previo) { previo.veces++; send(202, { evento_id: id, estado: 'pendiente', ya_recibido: true }); return }
        sim.eventos.set(id, { ref, body, veces: 1 })
        send(202, { evento_id: id, estado: 'pendiente', ya_recibido: false }); return
      }
      send(404, { error: 'ruta', mensaje: `Sin ruta ${method} ${ruta}` })
    })
  })
  await new Promise<void>(r => server.listen(opts.port, '127.0.0.1', () => r()))
  return sim
}
