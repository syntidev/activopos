'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useToast } from '@/components/ui/Toast'
import type { ActivoDTO, EventoPanelDTO, NivelDTO, PatrocinioDTO } from '@/types/patrocinios'
import config from '../../configuracion.module.css'
import { Selector, api, mensajeDe, texto, type DatosPatrocinio } from './comun'
import { Cobranza } from './Cobranza'
import { Activos, Paquetes } from './Inventario'
import { Patrocinantes } from './Patrocinantes'
import { Sitio } from './Sitio'
import styles from './tabEvento.module.css'

const VISTAS = ['Evento', 'Sitio', 'Patrocinantes'] as const
const SECCIONES = ['Activos', 'Paquetes', 'Patrocinantes', 'Cobranza'] as const

function Pestanas<T extends string>({ opciones, activa, onElegir, label }: { opciones: readonly T[]; activa: T; onElegir: (o: T) => void; label: string }) {
  return (
    <nav className={styles.pestanas} aria-label={label}>
      {opciones.map(o => (
        <button key={o} type="button" className={styles.pestana} aria-current={o === activa ? 'page' : undefined} onClick={() => onElegir(o)}>{o}</button>
      ))}
    </nav>
  )
}

const CIFRAS_EDITABLES = ['kilometros', 'ciclistas', 'ediciones'] as const

/** Cifras para guardar: conserva las claves ajenas a este formulario; 'km' si los kilómetros no son un número válido. */
function cifrasDeFormulario(d: FormData, previas: EventoPanelDTO['cifras']): Record<string, string | number> | null | 'km' {
  const nuevas: Record<string, string | number> = { ...(previas ?? {}) }
  for (const k of CIFRAS_EDITABLES) delete nuevas[k]
  const km = texto(d, 'kilometros')
  if (km) {
    const n = Number(km.replace(',', '.'))
    if (!Number.isFinite(n) || n <= 0) return 'km'
    nuevas.kilometros = n
  }
  for (const k of ['ciclistas', 'ediciones'] as const) {
    const v = texto(d, k)
    if (v) nuevas[k] = v
  }
  return Object.keys(nuevas).length ? nuevas : null
}

function DatosEvento({ evento, onGuardado }: { evento: EventoPanelDTO; onGuardado: (e: EventoPanelDTO) => void }) {
  const { toast } = useToast()
  const [guardando, setGuardando] = useState(false)
  const [pagos, setPagos] = useState(evento.datos_pago ?? [])
  const setPago = (i: number, campo: 'metodo' | 'detalle', valor: string): void =>
    setPagos(lista => lista.map((x, j) => (j === i ? { ...x, [campo]: valor } : x)))

  const guardar = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    if (pagos.some(p => Boolean(p.metodo.trim()) !== Boolean(p.detalle.trim()))) {
      toast('Completa método y datos en cada forma de pago, o quítala.', 'error')
      return
    }
    const cifras = cifrasDeFormulario(d, evento.cifras)
    if (cifras === 'km') {
      toast('Los kilómetros deben ser un número mayor que 0.', 'error')
      return
    }
    setGuardando(true)
    try {
      const llenos = pagos.filter(p => p.metodo.trim() && p.detalle.trim())
      const res = await api<{ evento: EventoPanelDTO }>(`/api/evento/${evento.id}`, 'PATCH', {
        nombre:            texto(d, 'nombre'),
        fecha_evento:      texto(d, 'fecha_evento'),
        tema:              texto(d, 'tema'),
        cifras,
        datos_pago:        llenos.length ? llenos : null,
        whatsapp_contacto: texto(d, 'whatsapp') || null,
      })
      onGuardado(res.evento)
      toast('Evento guardado.', 'success')
    } catch (err) {
      toast(mensajeDe(err), 'error')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <form onSubmit={e => void guardar(e)}>
      <div className={styles.grid}>
        <div className={styles.card}>
          <Input id="ev-nombre" name="nombre" label="Nombre del evento" required maxLength={120} defaultValue={evento.nombre} />
          <Input id="ev-fecha" name="fecha_evento" label="Fecha del evento" type="date" required defaultValue={evento.fecha_evento} />
          <Input id="ev-whatsapp" name="whatsapp" label="WhatsApp del evento" type="tel" maxLength={30} defaultValue={evento.whatsapp_contacto ?? ''} hint="Si lo dejas vacío, se usa el teléfono del negocio." />
          <Selector label="Diseño del sitio" name="tema" defaultValue={evento.tema}>
            <option value="clasico">Clásico</option>
            <option value="vdv2027">Gran Fondo VDV 2027</option>
          </Selector>
          <span className={config.label}>Cifras de la landing</span>
          <Input id="ev-km" name="kilometros" label="Kilómetros" type="number" min="1" step="any" inputMode="decimal" defaultValue={evento.cifras?.kilometros ?? ''} hint="Vacío: 200." />
          <Input id="ev-ciclistas" name="ciclistas" label="Ciclistas" maxLength={40} defaultValue={evento.cifras?.ciclistas ?? ''} placeholder="500" hint="Vacío: no se muestra." />
          <Input id="ev-ediciones" name="ediciones" label="Ediciones" maxLength={40} defaultValue={evento.cifras?.ediciones ?? ''} placeholder="5" hint="Vacío: no se muestra." />
        </div>
        <div className={styles.card}>
          <span className={config.label}>Datos para pagar</span>
          <p className={styles.suave}>Lo que se le enseña al patrocinante para que pague.</p>
          {pagos.map((p, i) => (
            <div key={i} className={styles.grupo}>
              <Input id={`ev-metodo-${i}`} label="Método" maxLength={40} value={p.metodo} onChange={e => setPago(i, 'metodo', e.target.value)} placeholder="Pago móvil" />
              <Input id={`ev-detalle-${i}`} label="Datos" maxLength={300} value={p.detalle} onChange={e => setPago(i, 'detalle', e.target.value)} placeholder="Banco, cédula, teléfono" />
              <button type="button" className={styles.miniPeligro} onClick={() => setPagos(l => l.filter((_, j) => j !== i))}>Quitar</button>
            </div>
          ))}
          {pagos.length < 10 && <button type="button" className={styles.mini} onClick={() => setPagos(l => [...l, { metodo: '', detalle: '' }])}>Agregar forma de pago</button>}
        </div>
      </div>
      <div className={config.saveRow}>
        <Button type="submit" loading={guardando}>Guardar</Button>
      </div>
    </form>
  )
}

export function TabEvento() {
  const [vista, setVista] = useState<(typeof VISTAS)[number]>('Evento')
  const [seccion, setSeccion] = useState<(typeof SECCIONES)[number]>('Patrocinantes')
  const [evento, setEvento] = useState<EventoPanelDTO | null>(null)
  const [listas, setListas] = useState<{ activos: ActivoDTO[]; niveles: NivelDTO[]; patrocinios: PatrocinioDTO[] }>({ activos: [], niveles: [], patrocinios: [] })
  const [rate, setRate] = useState<number | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const eventoId = evento?.id

  const recargar = useCallback(async (): Promise<void> => {
    if (!eventoId) return
    const url = `/api/evento/${eventoId}`
    try {
      const [a, n, p] = await Promise.all([
        api<{ activos: ActivoDTO[] }>(`${url}/activos`),
        api<{ niveles: NivelDTO[] }>(`${url}/niveles`),
        api<{ patrocinios: PatrocinioDTO[] }>(`${url}/patrocinios`),
      ])
      setListas({ activos: a.activos, niveles: n.niveles, patrocinios: p.patrocinios })
      setError(null)
    } catch {
      setError('No se pudo actualizar la lista. Recarga la página antes de repetir algo.')
    }
  }, [eventoId])

  useEffect(() => {
    api<{ eventos: EventoPanelDTO[] }>('/api/evento')
      // Mismo criterio que el sitio público: el activo de la edición más nueva.
      .then(r => setEvento(r.eventos.find(e => e.activo) ?? r.eventos[0] ?? null))
      .catch((err: unknown) => setError(mensajeDe(err)))
      .finally(() => setCargando(false))
    // Sin tasa no se bloquea nada: los montos dicen "Bs. sin tasa".
    api<{ rate: number }>('/api/rates/bcv').then(r => setRate(Number(r.rate) || null)).catch(() => setRate(null))
  }, [])

  useEffect(() => { void recargar() }, [recargar])

  const datos: DatosPatrocinio | null = evento ? { evento, ...listas, rate, recargar } : null

  return (
    <div className={config.configSection}>
      <div className={config.pageHeader}>
        <h2 className={config.pageTitle}>Evento</h2>
        <p className={config.pageSubtitle}>El sitio del evento y sus patrocinantes.</p>
      </div>
      {cargando && <p className={config.pageSubtitle}>Cargando…</p>}
      {error && <p className={config.errorMsg} role="alert">{error}</p>}
      {!cargando && !error && !datos && <p className={config.pageSubtitle}>Todavía no hay un evento creado para tu negocio.</p>}
      {datos && (
        <>
          <Pestanas opciones={VISTAS} activa={vista} onElegir={setVista} label="Evento" />
          {vista === 'Evento' && <DatosEvento evento={datos.evento} onGuardado={setEvento} />}
          {vista === 'Sitio' && <Sitio datos={datos} />}
          {vista === 'Patrocinantes' && (
            <>
              <Pestanas opciones={SECCIONES} activa={seccion} onElegir={setSeccion} label="Patrocinantes" />
              {seccion === 'Activos' && <Activos datos={datos} />}
              {seccion === 'Paquetes' && <Paquetes datos={datos} />}
              {seccion === 'Patrocinantes' && <Patrocinantes datos={datos} />}
              {seccion === 'Cobranza' && <Cobranza datos={datos} />}
            </>
          )}
        </>
      )}
    </div>
  )
}
