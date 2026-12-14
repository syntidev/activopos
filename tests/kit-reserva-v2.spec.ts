import net from 'net'
import { test, request as pwRequest, type APIRequestContext } from '@playwright/test'
import { expect } from './helpers/expect'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { ensureOwnBusinessA, estadoNegocio } from './helpers/own-business'
import { openOwnCashRegister, closeOwnCashRegister } from './cash-helpers'

/**
 * Kit Reserva v2 parte A (backend). Negocios propios que el spec siembra (ZZ A y "ZZ D Ajeno"): no depende de ningún otro. Correr con el servidor de prueba apuntando SMTP a este sumidero:
 *   SMTP_HOST=127.0.0.1 SMTP_PORT=2599 SMTP_USER=u SMTP_PASSWORD=p SMTP_FROM=pruebas@example.com
 * Cubre: correo con QR (SMTP simulado), búsqueda por cada criterio, entrega con código malo 422, doble entrega 409,
 * cobro en POS → sale_id + pagado.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const SMTP_PORT = 2599
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

let bid = 0
let adminId = 0
let slug = ''
let kitId = 0
let admin: APIRequestContext
let abriCaja = false
let ajenoBid = 0
let restaurar: () => void = () => {}
const AJENO_SLUG = 'zzd-ajeno'
const q = (query: string): string => sql(query.replace(/@BID/g, String(bid)))

/* Sumidero SMTP mínimo: acepta AUTH y guarda el mensaje crudo. */
const correos: string[] = []
const sink = net.createServer(socket => {
  let data = false
  let buf = ''
  socket.write('220 sink ESMTP\r\n')
  socket.on('data', chunk => {
    buf += chunk.toString('latin1')
    if (data) {
      if (!buf.endsWith('\r\n.\r\n')) return
      correos.push(buf)
      buf = ''
      data = false
      socket.write('250 OK queued\r\n')
      return
    }
    const lines = buf.split('\r\n')
    buf = lines.pop() ?? ''
    for (const l of lines) {
      const cmd = l.toUpperCase()
      if (cmd.startsWith('EHLO')) socket.write('250-sink\r\n250 AUTH PLAIN LOGIN\r\n')
      else if (cmd.startsWith('AUTH')) socket.write('235 OK\r\n')
      else if (cmd.startsWith('DATA')) { data = true; socket.write('354 go\r\n') }
      else if (cmd.startsWith('QUIT')) { socket.write('221 bye\r\n'); socket.end() }
      else socket.write('250 OK\r\n')
    }
  })
})

const CONFIG = `JSON_OBJECT('nombre_evento','ZZA Evento','fecha_texto','x','badge_hero','','seo_title','','seo_description','','activo',true,'mostrar_en_header',false)`
const limpiar = (): void => {
  const ventas = q("SELECT DISTINCT sale_id FROM reservas WHERE business_id=@BID AND cliente_nombre LIKE 'ZZA %' AND sale_id IS NOT NULL").split('\n').filter(Boolean).join(',')
  q("DELETE FROM reservas WHERE business_id=@BID AND cliente_nombre LIKE 'ZZA %'")
  if (ventas) {
    q(`DELETE FROM sale_payments WHERE sale_id IN (${ventas})`)
    q(`DELETE FROM sale_items WHERE sale_id IN (${ventas})`)
    q(`DELETE FROM sales WHERE business_id=@BID AND id IN (${ventas})`)
  }
}

let franelaId = 0
let otroId = 0
let ajenoId = 0
const limpiarExtras = (): void => {
  sql("DELETE v FROM product_variants v JOIN products p ON p.id=v.product_id WHERE p.name IN ('ZZA Franela','ZZA Otro','ZZA Ajeno') AND p.business_id IN (" + bid + "," + ajenoBid + ")")
  sql("DELETE FROM products WHERE name IN ('ZZA Franela','ZZA Otro','ZZA Ajeno') AND business_id IN (" + bid + "," + ajenoBid + ")")
}

const token = (role: string): Promise<string> =>
  new SignJWT({ userId: adminId, businessId: bid, role, name: 'ZZA Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))

test.beforeAll(async () => {
  test.setTimeout(120_000)
  await new Promise<void>(res => sink.listen(SMTP_PORT, '127.0.0.1', res))
  const b = ensureOwnBusinessA({ guardarEnv: false })
  bid = b.businessId; adminId = b.adminId; slug = b.slug
  restaurar = estadoNegocio(bid)
  // El "otro negocio" de las pruebas de extras también es del spec.
  if (sql(`SELECT COUNT(*) FROM businesses WHERE catalog_slug='${AJENO_SLUG}'`) === '0') {
    sql(`INSERT INTO businesses (name,email,catalog_slug,settings,updated_at) VALUES ('ZZ D Ajeno','ajeno@zzd.test','${AJENO_SLUG}','{}',NOW(3))`)
  }
  ajenoBid = Number(sql(`SELECT id FROM businesses WHERE catalog_slug='${AJENO_SLUG}'`))
  q("UPDATE businesses SET reservas_enabled=1, kit200k_config=" + CONFIG + " WHERE id=@BID")
  q("DELETE FROM products WHERE business_id=@BID AND name='ZZA Kit 200K'")
  q("INSERT INTO products (business_id, name, updated_at, price_per_unit_usd, product_type, active) VALUES (@BID, 'ZZA Kit 200K', NOW(3), 100, 'combo', 1)")
  kitId = Number(q("SELECT id FROM products WHERE business_id=@BID AND name='ZZA Kit 200K'"))
  limpiarExtras()
  // Franela propia (talla M, $30), otro producto propio y un producto AJENO (otro negocio de prueba) con variante a $1.
  q("INSERT INTO products (business_id, name, updated_at, price_per_unit_usd, product_type, active) VALUES (@BID, 'ZZA Franela', NOW(3), 30, 'simple', 1), (@BID, 'ZZA Otro', NOW(3), 5, 'simple', 1)")
  franelaId = Number(q("SELECT id FROM products WHERE business_id=@BID AND name='ZZA Franela'"))
  otroId = Number(q("SELECT id FROM products WHERE business_id=@BID AND name='ZZA Otro'"))
  q(`INSERT INTO product_variants (product_id, tipo, valor, price_usd, is_active) VALUES (${franelaId}, 'talla', 'M', 30, 1), (${otroId}, 'talla', 'S', 5, 1)`)
  q("INSERT INTO products (business_id, name, updated_at, price_per_unit_usd, product_type, active) VALUES (" + ajenoBid + ", 'ZZA Ajeno', NOW(3), 1, 'simple', 1)")
  ajenoId = Number(sql("SELECT id FROM products WHERE business_id=" + ajenoBid + " AND name='ZZA Ajeno'"))
  q(`INSERT INTO product_variants (product_id, tipo, valor, price_usd, is_active) VALUES (${ajenoId}, 'talla', 'XL', 1, 1)`)
  limpiar()
  admin = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: 'activopos_session=' + await token('admin') } })
  abriCaja = await openOwnCashRegister(admin)
})
test.afterAll(async () => {
  if (abriCaja) await closeOwnCashRegister(admin)
  limpiar()
  limpiarExtras()
  q("DELETE FROM products WHERE business_id=@BID AND name='ZZA Kit 200K'")
  restaurar()
  await new Promise<void>(res => sink.close(() => res()))
})

interface Creada { reservas: { id: number; ticket_number: string; correo_estado: string | null; correo_error: string | null }[]; codigo_retiro: string; correo_estado: string; pedido: { total_usd: number } }
let n = 0
const reservar = async (request: APIRequestContext, kits: number): Promise<Creada> => {
  n += 1
  const res = await request.post('/api/public/reservas/' + slug, {
    data: {
      cliente_nombre: 'ZZA Cliente ' + n, cliente_telefono: '0414-555000' + n, cliente_cedula: 'V-9876543' + n,
      cliente_correo: 'zza' + n + '@example.com', kit_id: kitId,
      kits: Array.from({ length: kits }, () => ({ componentes_tallas: { maillot: 'L', franela_dama: 'M' } })),
    },
  })
  expect(res.status(), await res.text()).toBe(201)
  return res.json() as Promise<Creada>
}

let pedido: Creada

test('reserva pública: correo llega con registro, QR (PNG inline), código y total; correo_estado=enviado', async ({ request }) => {
  correos.length = 0
  pedido = await reservar(request, 2)
  expect(pedido.codigo_retiro).toMatch(/^[A-HJKMNP-Z2-9]{6}$/)
  expect(pedido.correo_estado).toBe('enviado')
  expect(pedido.reservas.every(r => r.correo_error === null)).toBe(true)
  expect(correos).toHaveLength(1)
  const raw = correos[0]
  expect(raw).toMatch(new RegExp('To: .*zza' + n + '@example.com'))
  expect(raw).toContain('Content-ID: <qr-retiro>')
  expect(raw).toContain('iVBORw0KGgo') // PNG en base64
  for (const r of pedido.reservas) expect(raw).toContain(r.ticket_number)
  expect(raw).toContain(pedido.codigo_retiro)
  expect(raw).toContain('$200.00')
  expect(q(`SELECT COUNT(*) FROM reservas WHERE business_id=@BID AND correo_estado='enviado' AND cliente_nombre='ZZA Cliente ${n}'`)).toBe('2')
})

test('hash del código en DB, el mismo para todo el pedido', () => {
  const filas = q(`SELECT DISTINCT codigo_retiro, codigo_retiro_hash FROM reservas WHERE business_id=@BID AND cliente_nombre='ZZA Cliente ${n}'`).split('\n')
  expect(filas).toHaveLength(1)
  expect(filas[0]).toMatch(new RegExp('^' + pedido.codigo_retiro + '\\t[0-9a-f]{64}$'))
})

test('reenviar correo: 200 y segundo mensaje', async () => {
  correos.length = 0
  const ok = await admin.post(`/api/reservas/${pedido.reservas[0].id}/correo`)
  expect(ok.status(), await ok.text()).toBe(200)
  expect(correos).toHaveLength(1)
})

test('búsqueda: ticket, cédula, nombre, teléfono, código y texto del QR devuelven el pedido completo', async () => {
  const criterios = [pedido.reservas[1].ticket_number, 'V-9876543' + n, 'ZZA Cliente ' + n, '0414555000' + n, pedido.codigo_retiro, pedido.codigo_retiro.toLowerCase()]
  for (const c of criterios) {
    const r = await admin.get('/api/reservas/buscar?q=' + encodeURIComponent(c))
    expect(r.status(), c).toBe(200)
    const body = await r.json() as { pedidos: { reservas: { id: number }[]; pedido: { total_usd: number } }[] }
    const mio = body.pedidos.find(p => p.reservas.some(x => x.id === pedido.reservas[0].id))
    expect(mio, 'criterio ' + c).toBeTruthy()
    expect(mio?.reservas).toHaveLength(2) // el pedido entero aunque coincida una fila
    expect(mio?.pedido.total_usd).toBe(200)
  }
})

test('entregar con código incorrecto → 422; sin código ni cédula → 422', async () => {
  const id = pedido.reservas[0].id
  const mal = await admin.patch('/api/reservas/' + id, { data: { entregado: true, codigo_retiro: 'ZZZZZZ' } })
  expect(mal.status()).toBe(422)
  const nada = await admin.patch('/api/reservas/' + id, { data: { entregado: true } })
  expect(nada.status()).toBe(422)
  const cedulaSinMotivo = await admin.patch('/api/reservas/' + id, { data: { entregado: true, cedula: 'V-9876543' + n } })
  expect(cedulaSinMotivo.status()).toBe(422)
  expect(q(`SELECT entregado FROM reservas WHERE id=${id}`)).toBe('0')
})

test('entregar con código OK → 200; segunda entrega → 409 con fecha y quién', async () => {
  const id = pedido.reservas[0].id
  const ok = await admin.patch('/api/reservas/' + id, { data: { entregado: true, codigo_retiro: pedido.codigo_retiro.toLowerCase() } })
  expect(ok.status(), await ok.text()).toBe(200)
  expect(q(`SELECT entregado_por FROM reservas WHERE id=${id}`)).toBe(String(adminId))
  const otra = await admin.patch('/api/reservas/' + id, { data: { entregado: true, codigo_retiro: pedido.codigo_retiro } })
  expect(otra.status()).toBe(409)
  const body = await otra.json() as { entregado_at: string | null; entregado_por: string | null }
  expect(body.entregado_at).toBeTruthy()
  expect(body.entregado_por).toBe('ZZ A Admin')
})

test('cliente perdió el código: cédula + motivo entrega la otra reserva y guarda el motivo', async () => {
  const id = pedido.reservas[1].id
  const r = await admin.patch('/api/reservas/' + id, { data: { entregado: true, cedula: 'v9876543' + n, motivo: 'Perdió el correo' } })
  expect(r.status(), await r.text()).toBe(200)
  expect(q(`SELECT entrega_motivo FROM reservas WHERE id=${id}`)).toBe('Perdió el correo')
})

test('Cobrar en POS: borrador con el kit; al pagar → reserva pagada con sale_id, método y monto', async ({ request }) => {
  const p = await reservar(request, 1)
  const id = p.reservas[0].id

  const pos = await admin.post(`/api/reservas/${id}/pos`)
  expect(pos.status(), await pos.text()).toBe(200)
  const draft = await pos.json() as { draft_id: number; total_usd: number }
  expect(draft.total_usd).toBe(100)
  expect(q(`SELECT status FROM sales WHERE id=${draft.draft_id}`)).toBe('draft')
  expect(q(`SELECT sale_id FROM reservas WHERE id=${id}`)).toBe(String(draft.draft_id))
  expect(q(`SELECT pagado FROM reservas WHERE id=${id}`)).toBe('0')
  const otra = await admin.post(`/api/reservas/${id}/pos`) // idempotente: mismo borrador
  expect((await otra.json() as { draft_id: number }).draft_id).toBe(draft.draft_id)

  const rate = ((await (await admin.get('/api/rates/bcv')).json()) as { rate: number }).rate
  const metodo = Number(q("SELECT id FROM payment_methods WHERE business_id=@BID AND is_active=1 AND is_financing=0 ORDER BY id LIMIT 1"))
  const pay = await admin.patch(`/api/sales/${draft.draft_id}/pay`, { data: { payments: [{ payment_method_id: metodo, amount_usd: 100, amount_bs: Math.round(100 * rate * 100) / 100 }] } })
  expect(pay.status(), await pay.text()).toBe(200)
  expect(q(`SELECT pagado FROM reservas WHERE id=${id}`)).toBe('1')
  expect(Number(q(`SELECT pagado_monto FROM reservas WHERE id=${id}`))).toBe(100)
  expect(q(`SELECT pagado_metodo FROM reservas WHERE id=${id}`)).not.toBe('NULL')
  expect(q(`SELECT sale_id FROM reservas WHERE id=${id}`)).toBe(String(draft.draft_id))
  const yaPagado = await admin.post(`/api/reservas/${id}/pos`)
  expect(yaPagado.status()).toBe(409)
})

/* ── Extras de un anónimo: solo catálogo del negocio del slug; nombre, talla y precio desde la base ── */
const reservarConExtras = (request: APIRequestContext, extras: Record<string, unknown>[]) => {
  n += 1
  return request.post('/api/public/reservas/' + slug, {
    data: {
      cliente_nombre: 'ZZA Cliente ' + n, cliente_cedula: 'V-9876543' + (n % 10), cliente_correo: 'zza' + n + '@example.com', kit_id: kitId,
      kits: [{ componentes_tallas: { maillot: 'L', franela_dama: 'M' } }], extras,
    },
  })
}
const variante = (productId: number): number => Number(q(`SELECT id FROM product_variants WHERE product_id=${productId} LIMIT 1`))
const reservasDe = (): number => Number(q("SELECT COUNT(*) FROM reservas WHERE business_id=@BID AND cliente_nombre LIKE 'ZZA %'"))

test('extras: variante o producto de OTRO negocio, producto de otra línea o sin producto → 400 y no se crea reserva', async ({ request }) => {
  const antes = reservasDe()
  const casos: Record<string, unknown>[][] = [
    [{ nombre: 'Franela', cantidad: 1, product_id: ajenoId, variant_id: variante(ajenoId) }], // variante ajena
    [{ nombre: 'Franela', cantidad: 1, product_id: ajenoId }],                                // producto ajeno
    [{ nombre: 'Franela', cantidad: 1, product_id: franelaId, variant_id: variante(ajenoId) }], // producto propio + variante ajena
    [{ nombre: 'Franela', cantidad: 1, product_id: franelaId, variant_id: variante(otroId) }],  // variante de otro producto (propio)
    [{ nombre: 'GRATIS', cantidad: 3 }],                                                        // texto libre sin producto
    [{ nombre: 'Kit', cantidad: 1, product_id: kitId }],                                        // el kit (combo) no es un extra
  ]
  for (const extras of casos) {
    const res = await reservarConExtras(request, extras)
    expect(res.status(), JSON.stringify(extras)).toBe(400)
  }
  expect(reservasDe()).toBe(antes)
})

test('extras: el body no puede fijar precio ni nombre — el precio y el nombre salen de la base', async ({ request }) => {
  const conPrecio = await reservarConExtras(request, [{ nombre: 'Franela', cantidad: 1, product_id: franelaId, precio: 0.01 }])
  expect(conPrecio.status()).toBe(400) // campo desconocido: el schema es estricto

  const res = await reservarConExtras(request, [{ nombre: 'REGALO $0', cantidad: 2, talla: 'XXXL', product_id: franelaId, variant_id: variante(franelaId) }])
  expect(res.status(), await res.text()).toBe(201)
  const body = await res.json() as { pedido: { total_usd: number; extras: { nombre: string; talla: string | null; subtotal_usd: number | null }[] }; reservas: { id: number }[] }
  expect(body.pedido.extras).toEqual([{ nombre: 'ZZA Franela', cantidad: 2, talla: 'M', subtotal_usd: 60 }])
  expect(body.pedido.total_usd).toBe(160) // kit 100 + 2 × 30 de la base

  const guardado = q(`SELECT JSON_EXTRACT(extras,'$[0].nombre'), JSON_EXTRACT(extras,'$[0].talla') FROM reservas WHERE id=${body.reservas[0].id}`)
  expect(guardado).toBe('"ZZA Franela"\t"M"')
  const pos = await admin.post(`/api/reservas/${body.reservas[0].id}/pos`)
  expect(pos.status(), await pos.text()).toBe(200)
  expect((await pos.json() as { total_usd: number }).total_usd).toBe(160) // el cobro en POS tampoco confía en el body
})
