'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ChevronRight, ImageOff, Loader2, MapPin, MessageCircle, Minus, Plus, Send, X } from 'lucide-react'
import { useCart, WEIGHT_STEP } from '../CartContext'
import { CheckoutPaymentKind } from '@/components/catalog/CheckoutPaymentKind'
import { WEIGHT_STEP_CATALOGO_V2, fmtBs, fmtKg, fmtUsd } from '@/lib/catalog/v2'
import type { NegocioV2, PedidoRecibidoV2, TasaV2 } from '@/types/catalogo-v2'
import { usePedido } from './usePedido'
import { FotoProducto } from './FotoProducto'
import styles from './pedido.module.css'
import { desplazamiento } from './hooks'

interface Props {
  negocio:    NegocioV2
  tasa:       TasaV2
  /** Productos que se venden por peso (cantidad en kg, paso WEIGHT_STEP_CATALOGO_V2). */
  porPeso:    ReadonlySet<number>
  /** Teléfono: pantalla completa abierta. En computador el pedido vive en el panel lateral y esto no aplica. */
  abierto:    boolean
  /** true en computador (≥ 1024 px): panel lateral fijo, sin diálogo. */
  escritorio: boolean
  onCerrar:   () => void
  onEnviado:  (p: PedidoRecibidoV2) => void
  /** Pedidos de este dispositivo aún pendientes (≤ 24 h): el servidor admite 3 sin atender por teléfono. */
  pendientes: number
}

const TOPE_PENDIENTES = 3

/**
 * Pedido en 1 pantalla (sin modal sobre cajón ni asistente de pasos). De entrada solo el resumen: líneas, total $ y Bs con tasa
 * y fecha y "Hacer pedido". Al pulsarlo se despliegan, en la misma pantalla, datos, entrega y pago con "Enviar pedido".
 * Lo que puede impedir el pedido se avisa ARRIBA, antes de rellenar. Nada de configuración interna del negocio al cliente.
 */
export function PedidoUnaPantalla({ negocio, tasa, porPeso, abierto, escritorio, onCerrar, onEnviado, pendientes }: Props) {
  const { cart, updateCartQty } = useCart()
  const visible = escritorio || abierto
  const p = usePedido(negocio.slug, negocio.financiadora, visible, onEnviado, tasa.valor)
  const cerrarRef = useRef<HTMLButtonElement>(null)
  const datosRef = useRef<HTMLFieldSetElement>(null)
  /** Datos, entrega y pago: plegados hasta "Hacer pedido". */
  const [datos, setDatos] = useState(false)

  // Pantalla completa en teléfono: bloquea el scroll de fondo, Escape cierra y el foco entra al diálogo.
  useEffect(() => {
    if (escritorio || !abierto) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !p.enviando) onCerrar() }
    document.addEventListener('keydown', onKey)
    const t = setTimeout(() => cerrarRef.current?.focus(), 40)
    return () => { document.body.style.overflow = prev; document.removeEventListener('keydown', onKey); clearTimeout(t) }
  }, [abierto, escritorio, onCerrar, p.enviando])

  const vacio = cart.length === 0
  const deshabilitado = p.enviando
  const conWhatsapp = negocio.telefono.length > 0

  // Sin productos vuelve al resumen: el próximo pedido empieza otra vez por "Hacer pedido".
  useEffect(() => { if (vacio) setDatos(false) }, [vacio])

  const hacerPedido = (): void => {
    setDatos(true)
    // Tras desplegar: los datos a la vista y el foco en el primer campo vacío.
    window.setTimeout(() => {
      const caja = datosRef.current
      caja?.scrollIntoView({ behavior: desplazamiento(), block: 'start' })
      const vacioCampo = Array.from(caja?.querySelectorAll<HTMLInputElement>('input') ?? []).find(i => !i.value)
      vacioCampo?.focus({ preventScroll: true })
    }, 30)
  }

  return (
    <div
      className={`${styles.pedido} ${abierto ? styles.abierto : ''}`}
      role={escritorio ? 'region' : 'dialog'}
      aria-modal={escritorio ? undefined : true}
      aria-label="Tu pedido"
      data-testid="pedido"
      tabIndex={-1}
    >
      <div className={styles.cabeza}>
        <h2 className={styles.titulo}>Tu pedido</h2>
        {!escritorio && (
          <button ref={cerrarRef} type="button" className={styles.cerrar} onClick={onCerrar} disabled={deshabilitado} aria-label="Cerrar pedido">
            <X size={22} aria-hidden="true" />
          </button>
        )}
      </div>

      {vacio ? (
        <p className={styles.vacio}>Tu pedido está vacío. Toca <b>+</b> en un producto para agregarlo.</p>
      ) : (
        <div className={styles.cuerpo}>
          {/* ── Avisos ANTES de rellenar ─────────────────────── */}
          {pendientes >= TOPE_PENDIENTES && (
            <div className={styles.avisos} role="status">
              <p className={styles.aviso} data-testid="aviso-pendientes">
                <AlertTriangle size={16} aria-hidden="true" />
                Ya tienes {pendientes} pedidos pendientes en este negocio. Se admiten {TOPE_PENDIENTES} sin atender por teléfono:
                espera a que los confirmen antes de enviar otro.
              </p>
            </div>
          )}

          {/* ── Líneas ──────────────────────────────────────── */}
          <ul className={styles.lineas} aria-label="Productos del pedido">
            {cart.map(i => {
              const kg = i.by_weight === true || (porPeso.has(i.product_id) && i.variant_id === undefined)
              const paso = kg ? WEIGHT_STEP_CATALOGO_V2 : 1
              // CartContext: las líneas marcadas by_weight se mueven en pasos del POS (0,1 kg); las demás, en la cantidad dada.
              const mover = (kgOUnidades: number): void => updateCartQty(i.product_id, i.variant_id, i.by_weight ? Math.round(kgOUnidades / WEIGHT_STEP) : kgOUnidades)
              const cant = kg ? fmtKg(i.qty) : String(i.qty)
              return (
                <li key={`${i.product_id}-${i.variant_id ?? 'b'}`} className={styles.linea}>
                  <span className={styles.lineaFoto}>
                    {i.image_url ? <FotoProducto src={i.image_url} /> : <ImageOff size={18} aria-hidden="true" />}
                  </span>
                  <span className={styles.lineaInfo}>
                    <span className={styles.lineaNombre}>{i.name}</span>
                    {i.variant_label && <span className={styles.lineaVar}>{i.variant_label}</span>}
                    <span className={styles.lineaPrecio}>
                      {fmtUsd(i.qty * i.price_usd)} · {fmtBs(i.qty * i.price_usd, tasa.valor)}
                    </span>
                  </span>
                  <span className={styles.lineaCtrl} role="group" aria-label={`Cantidad de ${i.name}`}>
                    <button type="button" disabled={deshabilitado} onClick={() => mover(-Math.min(paso, i.qty))}
                      aria-label={`Quitar ${kg ? fmtKg(paso) : 'uno'} de ${i.name}`}><Minus size={16} aria-hidden="true" /></button>
                    <output aria-live="polite">{cant}</output>
                    <button type="button" disabled={deshabilitado} onClick={() => mover(paso)}
                      aria-label={`Agregar ${kg ? fmtKg(paso) : 'uno'} más de ${i.name}`}><Plus size={16} aria-hidden="true" /></button>
                  </span>
                </li>
              )
            })}
          </ul>

          {!datos && <Totales p={p} tasa={tasa} />}

          {!datos && (
            <button type="button" className={styles.enviar} onClick={hacerPedido} data-testid="hacer-pedido">
              Hacer pedido
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          )}

          {datos && (<>
          {/* ── Tus datos ───────────────────────────────────── */}
          <fieldset ref={datosRef} className={`${styles.bloque} ${styles.bloqueDatos}`} disabled={deshabilitado}>
            <legend className={styles.bloqueTitulo}>Tus datos</legend>
            {p.memoria && (
              <p className={styles.memoria} role="status" data-testid="checkout-memory-notice">
                Usamos tus datos del último pedido ·{' '}
                <button type="button" className={styles.linkBtn} onClick={() => p.setMemoria(false)}>Cambiar</button> ·{' '}
                <button type="button" className={styles.linkBtn} data-testid="checkout-not-me" onClick={p.noSoyYo}>No soy yo</button>
              </p>
            )}
            <label className={styles.campo}>
              <span className={styles.etiqueta}>Nombre <span className={styles.req} aria-hidden="true">*</span></span>
              <input className={`${styles.input} ${p.campoError === 'nombre' ? styles.inputError : ''}`} value={p.nombre}
                onChange={e => { p.setNombre(e.target.value); if (p.campoError === 'nombre') p.setCampoError(null) }}
                autoComplete="name" placeholder="Tu nombre" aria-invalid={p.campoError === 'nombre'} required data-testid="checkout-name" />
            </label>
            <label className={styles.campo}>
              <span className={styles.etiqueta}>WhatsApp <span className={styles.req} aria-hidden="true">*</span></span>
              <input className={`${styles.input} ${p.campoError === 'telefono' ? styles.inputError : ''}`} value={p.telefono}
                onChange={e => { p.setTelefono(e.target.value); if (p.campoError === 'telefono') p.setCampoError(null) }}
                type="tel" inputMode="numeric" autoComplete="tel" placeholder="0412 1234567" aria-invalid={p.campoError === 'telefono'}
                required data-testid="checkout-phone" />
              {p.campoError === 'telefono' && <span className={styles.errorCampo}>Escribe tu teléfono con 10 u 11 dígitos, por ejemplo 04241234567.</span>}
            </label>
            <label className={styles.campo}>
              <span className={styles.etiqueta}>Cédula <span className={styles.opc}>{p.esCashea ? '(la pide ' + p.nombreCashea + ')' : '(opcional)'}</span></span>
              <input className={`${styles.input} ${p.errCedula ? styles.inputError : ''}`} value={p.cedula}
                onChange={e => { p.setCedula(e.target.value); if (p.errCedula) p.setErrCedula(null) }}
                inputMode="numeric" autoComplete="off" placeholder="12345678" aria-invalid={p.errCedula !== null} data-testid="checkout-cedula" />
              {p.errCedula && <span className={styles.errorCampo} data-testid="checkout-cedula-error">{p.errCedula}</span>}
            </label>
          </fieldset>

          {/* ── Entrega ─────────────────────────────────────── */}
          <fieldset className={styles.bloque} disabled={deshabilitado}>
            <legend className={styles.bloqueTitulo}>Entrega</legend>
            <div className={styles.chips} role="radiogroup" aria-label="Cómo recibes el pedido">
              {([['pickup', 'Retiro en tienda'], ['delivery', 'Delivery']] as const).map(([k, t]) => (
                <button key={k} type="button" role="radio" aria-checked={p.entrega === k}
                  className={`${styles.chip} ${p.entrega === k ? styles.chipActivo : ''}`} onClick={() => p.setEntrega(k)}
                  data-testid={`checkout-delivery-${k}`}>{t}</button>
              ))}
            </div>
            {p.entrega === 'delivery' && (
              <div className={styles.entregaCampos}>
                {p.envios.length > 0 && (
                  <div className={styles.chips} role="radiogroup" aria-label="Método de envío" data-testid="checkout-methods">
                    {p.envios.map(m => (
                      <button key={m.id} type="button" role="radio" aria-checked={p.envioId === m.id}
                        className={`${styles.chip} ${p.envioId === m.id ? styles.chipActivo : ''}`} onClick={() => p.setEnvioId(m.id)}
                        data-testid={`checkout-method-${m.code}`}>{m.label}</button>
                    ))}
                  </div>
                )}
                {p.envioElegido?.instructions && <p className={styles.nota}>{p.envioElegido.instructions}</p>}
                {p.conZonas && (
                  <label className={styles.campo}>
                    <span className={styles.etiqueta}>Zona de entrega <span className={styles.req} aria-hidden="true">*</span></span>
                    <select className={styles.input} value={p.zona} onChange={e => p.setZona(Number(e.target.value))}>
                      <option value={-1} disabled>Elige tu zona…</option>
                      {p.infoEntrega!.zones!.map((z, idx) => (
                        <option key={z.nombre} value={idx}>{z.nombre} — {fmtUsd(z.precio)} · {fmtBs(z.precio, tasa.valor)}</option>
                      ))}
                    </select>
                  </label>
                )}
                {p.hayGuardada && (
                  <label className={styles.check}>
                    <input type="checkbox" checked={p.usarGuardada} onChange={e => p.setUsarGuardada(e.target.checked)} data-testid="checkout-use-saved" />
                    Enviar a la misma dirección guardada
                  </label>
                )}
                {p.envioElegido?.requires_branch && (
                  <label className={styles.campo}>
                    <span className={styles.etiqueta}>Oficina de destino <span className={styles.req} aria-hidden="true">*</span></span>
                    <input className={styles.input} value={p.oficina} onChange={e => p.setOficina(e.target.value)} maxLength={120}
                      placeholder="Ej. MRW Porlamar" data-testid="checkout-branch" />
                  </label>
                )}
                {!p.usarGuardada && (
                  <label className={styles.campo}>
                    <span className={styles.etiqueta}>Dirección <span className={styles.req} aria-hidden="true">*</span></span>
                    <input className={`${styles.input} ${p.campoError === 'entrega' ? styles.inputError : ''}`} value={p.direccion}
                      onChange={e => p.setDireccion(e.target.value)} autoComplete="street-address"
                      placeholder="Estado, ciudad, calle, edificio" data-testid="checkout-address" />
                    <button type="button" className={styles.gps} onClick={p.usarUbicacion} disabled={p.gps.cargando}>
                      {p.gps.cargando ? <Loader2 size={16} className={styles.girar} aria-hidden="true" /> : <MapPin size={16} aria-hidden="true" />}
                      {p.gps.cargando ? 'Buscando tu ubicación…' : 'Usar mi ubicación'}
                    </button>
                    {p.gps.error && <span className={styles.errorCampo}>{p.gps.error}</span>}
                  </label>
                )}
                <label className={styles.campo}>
                  <span className={styles.etiqueta}>Quién recibe <span className={styles.opc}>(opcional)</span></span>
                  <input className={styles.input} value={p.recibe} onChange={e => p.setRecibe(e.target.value)} placeholder="Nombre y apellido" />
                </label>
                {!p.conZonas && !p.tarifaFija && (
                  <p className={styles.nota}>El costo del envío se coordina por WhatsApp antes de confirmar.</p>
                )}
              </div>
            )}
            <label className={styles.campo}>
              <span className={styles.etiqueta}>Referencia o sector <span className={styles.opc}>(opcional)</span></span>
              <input className={styles.input} value={p.referencia} onChange={e => p.setReferencia(e.target.value)} placeholder="Ej. El Paraíso, piso 2" />
            </label>
          </fieldset>

          {/* ── Pago ────────────────────────────────────────── */}
          <fieldset className={styles.bloque} disabled={deshabilitado}>
            <legend className={styles.bloqueTitulo}>Pago</legend>
            <CheckoutPaymentKind
              kind={p.esCashea ? 'cashea' : p.tipoPago}
              onChange={p.cambiarTipoPago}
              financing={p.financing}
              blockedNames={p.bloqueadosCashea}
              disabled={deshabilitado}
              showBs={p.bsOption}
              showDivisa={p.divisaOption}
            />
            {p.metodosVisibles.length > 0 && (
              <div className={styles.chips} role="radiogroup" aria-label="Método de pago">
                {p.metodosVisibles.map(m => (
                  <button key={m.id} type="button" role="radio" aria-checked={p.metodo === m.name}
                    className={`${styles.chip} ${p.metodo === m.name ? styles.chipActivo : ''}`} onClick={() => p.setMetodo(m.name)}>
                    {m.label ?? m.name}
                  </button>
                ))}
              </div>
            )}
          </fieldset>

          <Totales p={p} tasa={tasa} />

          {p.error && <p className={styles.error} role="alert" data-testid="checkout-error">{p.error}</p>}
          {p.faltan.length > 0 && <p className={styles.faltan}>Para enviar falta {p.faltan.join(', ')}.</p>}

          <button
            type="button"
            className={styles.enviar}
            onClick={() => { void p.enviar() }}
            disabled={deshabilitado || p.faltan.length > 0 || (p.esCashea && p.bloqueadosCashea.length > 0)}
            data-testid="checkout-submit"
          >
            {p.enviando ? <Loader2 size={18} className={styles.girar} aria-hidden="true" />
              : conWhatsapp ? <MessageCircle size={18} aria-hidden="true" /> : <Send size={18} aria-hidden="true" />}
            {p.enviando ? 'Enviando…' : conWhatsapp ? 'Enviar pedido por WhatsApp' : 'Enviar pedido'}
          </button>
          {!conWhatsapp && <p className={styles.faltan} data-testid="pedido-contacto">Te contactaremos al número que dejes.</p>}
          </>)}
        </div>
      )}
    </div>
  )
}

/** Total del pedido ($ y Bs, con envío si aplica) con la tasa y la fecha: igual en el resumen y con los datos desplegados. */
function Totales({ p, tasa }: { p: ReturnType<typeof usePedido>; tasa: TasaV2 }) {
  return (
    <div className={styles.totales}>
      {p.costoEnvio > 0 && (
        <>
          <p className={styles.filaTotal}><span>Productos</span><span>{fmtUsd(p.subtotalUsd)} · {fmtBs(p.subtotalUsd, tasa.valor)}</span></p>
          <p className={styles.filaTotal}><span>Envío</span><span>{fmtUsd(p.costoEnvio)} · {fmtBs(p.costoEnvio, tasa.valor)}</span></p>
        </>
      )}
      <p className={styles.total} data-testid="pedido-total">
        <span>Total</span>
        <span className={styles.totalMontos}>
          <b>{fmtUsd(p.totalUsd)}</b>
          <b>{fmtBs(p.totalUsd, tasa.valor)}</b>
        </span>
      </p>
      <p className={styles.tasa}>Tasa BCV {tasa.valor.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · {tasa.fecha}</p>
    </div>
  )
}
