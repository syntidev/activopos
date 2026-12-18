'use client'

import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, Link2, PlugZap, RotateCw } from 'lucide-react'
import { Badge, BarraBusqueda, Button, Campo, FilaSwitch, Pestanas, Seccion, useToast } from '@/components/ui'
import { KREDIX_METODOS, KREDIX_MODALIDADES, type KredixEnvioFila, type KredixMetodo, type KredixReglas, type KredixModalidad, type KredixSettings } from '@/types/kredix'
import styles from '@/components/kredix/Kredix.module.css'

interface MetodoPago { id: number; name: string; type: string }

const METODO_LABEL: Record<KredixMetodo, string> = {
  efectivo: 'Efectivo', zelle: 'Zelle', binance: 'Binance', transferencia: 'Transferencia', pago_movil: 'Pago Móvil', punto_venta: 'Punto de venta',
}
const MODALIDAD_LABEL: Record<KredixModalidad, string> = { divisa: 'Divisa ($)', bcv: 'BCV (Bs a la tasa del día)' }
const ESTADO_BADGE: Record<KredixEnvioFila['estado'], { v: 'success' | 'warning' | 'danger' | 'neutral'; t: string }> = {
  enviado: { v: 'success', t: 'Enviado' }, pendiente: { v: 'neutral', t: 'Pendiente' }, error: { v: 'warning', t: 'Error: reintenta' }, rechazado: { v: 'danger', t: 'Rechazado' },
}
const SUBTIPO: Record<string, string> = { credito: 'Crédito', contado: 'Contado con serial', devolucion: 'Devolución', anulacion: 'Anulación' }
const subtipoTexto = (e: KredixEnvioFila): string =>
  e.subtipo === 'credito' && e.plan ? `Crédito · plan de ${e.plan.numero_cuotas} cuota${e.plan.numero_cuotas === 1 ? '' : 's'}` : SUBTIPO[e.subtipo] ?? e.subtipo
const FILTROS = [
  { id: '', label: 'Todos' }, { id: 'pendiente', label: 'Pendientes' }, { id: 'error', label: 'Con error' },
  { id: 'rechazado', label: 'Rechazados' }, { id: 'enviado', label: 'Enviados' },
]
/** Lo que sugiere el tipo del método (igual que el servidor cuando no hay mapeo). */
const sugerido = (type: string): KredixMetodo =>
  type === 'cash' ? 'efectivo' : type === 'zelle' ? 'zelle' : type === 'binance' ? 'binance' : type === 'card' ? 'punto_venta' : 'transferencia'

const moraValida = (t: string): boolean => {
  const v = Number(t.replace(',', '.'))
  return t.trim() !== '' && Number.isFinite(v) && v >= 0 && v <= 100
}

/** Configuración › Integraciones › Kredix. Solo existe con Business.kredix_enabled (page.tsx) y solo para el admin. */
export function TabKredix() {
  const { toast } = useToast()
  const [configurado, setConfigurado] = useState<boolean | null>(null)
  const [settings, setSettings] = useState<KredixSettings | null>(null)
  const [metodos, setMetodos] = useState<MetodoPago[]>([])
  const [probando, setProbando] = useState(false)
  const [conexion, setConexion] = useState<{ ok: boolean; mensaje: string } | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [estado, setEstado] = useState('')
  const [q, setQ] = useState('')
  const [envios, setEnvios] = useState<KredixEnvioFila[] | null>(null)
  const [reintentando, setReintentando] = useState<number | null>(null)
  // Métodos con los que Kredix acepta la inicial (GET /reglas-credito → metodos_inicial). Sin conexión: los del contrato.
  const [metodosKredix, setMetodosKredix] = useState<KredixMetodo[]>([...KREDIX_METODOS])
  // % de mora sugerido (texto mientras se edita; se guarda al salir del campo).
  const [moraTxt, setMoraTxt] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/integraciones/kredix/config').then(r => r.ok ? r.json() as Promise<{ configurado: boolean; settings: KredixSettings; metodos: MetodoPago[] }> : null)
      .then(j => { if (j) { setConfigurado(j.configurado); setSettings(j.settings); setMetodos(j.metodos) } })
      .catch(() => {})
    fetch('/api/integraciones/kredix/reglas').then(r => r.ok ? r.json() as Promise<{ reglas: KredixReglas }> : null)
      .then(j => { if (j?.reglas.metodos_inicial.length) setMetodosKredix(j.reglas.metodos_inicial) })
      .catch(() => {})
  }, [])

  const cargarEnvios = useCallback(() => {
    const p = new URLSearchParams()
    if (estado) p.set('estado', estado)
    if (q.trim()) p.set('q', q.trim())
    fetch(`/api/integraciones/kredix/envios?${p.toString()}`).then(r => r.ok ? r.json() as Promise<{ envios: KredixEnvioFila[] }> : null)
      .then(j => setEnvios(j?.envios ?? [])).catch(() => setEnvios([]))
  }, [estado, q])
  useEffect(() => { const t = setTimeout(cargarEnvios, 250); return () => clearTimeout(t) }, [cargarEnvios])

  const guardar = async (cambio: Partial<KredixSettings>): Promise<void> => {
    if (!settings) return
    const anterior = settings
    setSettings({ ...settings, ...cambio }); setGuardando(true)
    try {
      const r = await fetch('/api/integraciones/kredix/config', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cambio) })
      if (!r.ok) throw new Error((await r.json().catch(() => ({})) as { error?: string }).error ?? 'No se pudo guardar')
      toast('Guardado', 'success')
    } catch (e) { setSettings(anterior); toast(e instanceof Error ? e.message : 'No se pudo guardar', 'error') } finally { setGuardando(false) }
  }

  const probar = async (): Promise<void> => {
    setProbando(true)
    try {
      const j = await (await fetch('/api/integraciones/kredix/probar', { method: 'POST' })).json() as { conectado?: boolean; mensaje?: string }
      setConexion({ ok: j.conectado === true, mensaje: j.mensaje ?? '' })
    } catch { setConexion({ ok: false, mensaje: 'No se pudo probar la conexión.' }) } finally { setProbando(false) }
  }

  const reintentar = async (id: number): Promise<void> => {
    setReintentando(id)
    try {
      const j = await (await fetch(`/api/integraciones/kredix/envios/${id}/reintentar`, { method: 'POST' })).json() as { estado?: string; mensaje?: string; error?: string }
      toast(j.mensaje ?? j.error ?? 'Listo', j.estado === 'enviado' ? 'success' : 'warning')
      cargarEnvios()
    } finally { setReintentando(null) }
  }

  return (
    <div className={styles.raiz} data-testid="tab-kredix">
      <div data-ajuste="kredix-conexion">
        <Seccion titulo="Conexión con Kredix" icono={<PlugZap size={18} aria-hidden="true" />}
          descripcion="Kredix lleva el crédito, la cobranza y los seriales. ActivoPOS le envía las ventas a Crédito Kredix y las de productos con serial.">
          <div className={styles.estadoLinea}>
            {configurado === null ? <Badge variant="neutral">Cargando…</Badge>
              : configurado ? <Badge variant="info">Configurado en el servidor</Badge> : <Badge variant="warning">Sin conectar</Badge>}
            {conexion && <Badge variant={conexion.ok ? 'success' : 'danger'}>{conexion.mensaje}</Badge>}
            <Button size="sm" variant="secondary" onClick={() => void probar()} loading={probando} data-testid="kredix-probar">Probar</Button>
          </div>
          {configurado === false && <p className={styles.muted}>Sin conexión las ventas igual se cierran: quedan en la bandeja y se envían cuando Kredix esté conectado.</p>}
        </Seccion>
      </div>

      <div data-ajuste="kredix-permisos">
        <Seccion titulo="Quién vende a Crédito Kredix">
          <FilaSwitch
            etiqueta="Cajeros pueden vender a Crédito Kredix"
            ayuda="Apagado: solo el administrador ve «Crédito Kredix» en el cobro."
            activo={settings?.cajeros_credito ?? false}
            disabled={!settings || guardando}
            onChange={v => void guardar({ cajeros_credito: v })}
          />
        </Seccion>
      </div>

      <div data-ajuste="kredix-metodos">
        <Seccion titulo="Inicial y modalidad" descripcion="Con qué método queda registrada en Kredix la inicial (o la venta de contado) cobrada aquí. Kredix la marca «Cobrado en ActivoPOS»: no la cuenta dos veces.">
          <div className={styles.mapeo}>
            {metodos.map(m => {
              const valor = settings?.mapeo_metodos[String(m.id)] ?? sugerido(m.type)
              const aceptado = metodosKredix.includes(valor)
              return (
                <Campo key={m.id} as="select" label={m.name} value={valor}
                  disabled={!settings || guardando}
                  error={aceptado ? undefined : `Kredix no acepta «${METODO_LABEL[valor]}» para la inicial: elige otro.`}
                  data-testid={`kredix-mapeo-${m.id}`}
                  onChange={e => settings && void guardar({ mapeo_metodos: { ...settings.mapeo_metodos, [String(m.id)]: e.target.value as KredixMetodo } })}>
                  {(aceptado ? metodosKredix : [valor, ...metodosKredix]).map(k => <option key={k} value={k}>{METODO_LABEL[k]}</option>)}
                </Campo>
              )
            })}
            <Campo as="select" label="Modalidad por defecto del crédito" value={settings?.modalidad ?? 'divisa'} disabled={!settings || guardando}
              onChange={e => void guardar({ modalidad: e.target.value as KredixModalidad })}>
              {KREDIX_MODALIDADES.map(k => <option key={k} value={k}>{MODALIDAD_LABEL[k]}</option>)}
            </Campo>
          </div>
        </Seccion>
      </div>

      <div data-ajuste="kredix-plan">
        <Seccion titulo="Ventas financiadas con plan"
          descripcion="En el cobro a Crédito Kredix, «Financiar con plan» crea cuotas con fecha y mora en Kredix. Viene apagado: el crédito simple es el de los clientes de la casa.">
          <Campo label="% de mora sugerido para planes" type="number" inputMode="decimal" min={0} max={100} step="0.01"
            value={moraTxt ?? String(settings?.mora_sugerida ?? 0)} disabled={!settings || guardando}
            data-testid="kredix-mora-sugerida"
            hint="Se precarga al encender el plan; el cajero lo puede cambiar en cada venta. De 0 a 100."
            error={moraTxt !== null && !moraValida(moraTxt) ? 'Escribe un número de 0 a 100.' : undefined}
            onChange={e => setMoraTxt(e.target.value)}
            onBlur={() => {
              if (moraTxt === null || !settings) return
              if (!moraValida(moraTxt)) return
              const v = Number(moraTxt.replace(',', '.'))
              setMoraTxt(null)
              if (v !== settings.mora_sugerida) void guardar({ mora_sugerida: v })
            }} />
        </Seccion>
      </div>

      <div data-ajuste="kredix-envios">
        <Seccion titulo="Bandeja de envíos a Kredix" icono={<Link2 size={18} aria-hidden="true" />}
          descripcion="Cada venta o devolución que va a Kredix. «Error» se reintenta solo; «Rechazado» necesita que alguien lo revise.">
          <BarraBusqueda valor={q} onChange={setQ} placeholder="Ticket, cliente o referencia" ariaLabel="Buscar envíos a Kredix"
            filtros={<Pestanas items={FILTROS} valor={estado} onChange={setEstado} ariaLabel="Estado del envío" />} />
          {envios === null ? <p className={styles.muted}>Cargando…</p> : envios.length === 0 ? <p className={styles.muted}>No hay envíos con ese filtro.</p> : (
            <ul className={styles.lista} data-testid="kredix-bandeja">
              {envios.map(e => (
                <li key={e.id} className={styles.envio} data-testid={`kredix-envio-${e.id}`}>
                  <div className={styles.resultadoDatos}>
                    <span className={styles.resultadoNombre}>{e.ticket_number} · {subtipoTexto(e)}</span>
                    <span className={styles.resultadoMeta}>{e.cliente ?? 'Sin cliente'} · {new Date(e.created_at).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })}{e.intentos > 0 ? ` · ${e.intentos} intento${e.intentos === 1 ? '' : 's'}` : ''}</span>
                    {e.ultimo_error && e.estado !== 'enviado' && <span className={styles.resultadoMeta}>{e.ultimo_error}</span>}
                    <span className={styles.badges}><Badge variant={ESTADO_BADGE[e.estado].v} size="sm">{ESTADO_BADGE[e.estado].t}</Badge></span>
                  </div>
                  <div className={styles.envioAcciones}>
                    {e.estado !== 'enviado' && (
                      <Button size="sm" variant="secondary" leftIcon={<RotateCw size={14} aria-hidden="true" />} loading={reintentando === e.id} onClick={() => void reintentar(e.id)}>Reintentar</Button>
                    )}
                    {e.url && <a className={styles.enlace} href={e.url} target="_blank" rel="noopener noreferrer">Ver en Kredix <ExternalLink size={14} aria-hidden="true" /></a>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Seccion>
      </div>
    </div>
  )
}
