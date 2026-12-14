'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useToast } from '@/components/ui/Toast'
import type { PuntoDTO, ServicioPunto } from '@/types/evento-puntos'
import config from '../../configuracion.module.css'
import { Casilla, api, mensajeDe, texto, type DatosPatrocinio } from './comun'
import styles from './tabEvento.module.css'

type TipoImagen = 'portada' | 'kit' | 'kit_detalle'
const IMAGENES: { tipo: TipoImagen; label: string }[] = [
  { tipo: 'portada', label: 'Foto de portada' },
  { tipo: 'kit', label: 'Foto del kit' },
  { tipo: 'kit_detalle', label: 'Detalle del kit (opcional)' },
]
const SERVICIOS: { id: ServicioPunto; label: string }[] = [
  { id: 'agua', label: 'Agua' }, { id: 'isotonico', label: 'Isotónico' }, { id: 'fruta', label: 'Fruta' },
  { id: 'gel', label: 'Gel' }, { id: 'mecanica', label: 'Mecánica' }, { id: 'medico', label: 'Médico' }, { id: 'bano', label: 'Baño' },
]

/** Vista previa firmada (7 días, revocable) del sitio con el diseño nuevo aunque el público vea el telón. */
function VistaPrevia({ eventoId }: { eventoId: number }) {
  const { toast } = useToast()
  const [link, setLink] = useState<{ url: string; expira: string } | null>(null)
  const hacer = async (accion: () => Promise<void>): Promise<void> => {
    try { await accion() } catch (err) { toast(mensajeDe(err), 'error') }
  }
  return (
    <div className={styles.card}>
      <span className={config.label}>Vista previa</span>
      <p className={styles.suave}>Un enlace privado (vale 7 días) para ver el sitio completo antes de que el público lo vea. No se indexa.</p>
      <div className={styles.acciones}>
        <button type="button" className={styles.miniPrimario} onClick={() => void hacer(async () => {
          const r = await api<{ url: string; expira: string }>(`/api/evento/${eventoId}/vista-previa`, 'POST')
          setLink(r)
        })}>Ver vista previa</button>
        <button type="button" className={styles.miniPeligro} onClick={() => void hacer(async () => {
          await api(`/api/evento/${eventoId}/vista-previa`, 'DELETE')
          setLink(null)
          toast('Enlaces revocados.', 'success')
        })}>Revocar enlaces</button>
      </div>
      {link && (
        <>
          <Input id="vp-url" label="Enlace" readOnly value={link.url} onFocus={e => e.currentTarget.select()} />
          <div className={styles.acciones}>
            <a className={styles.mini} href={link.url} target="_blank" rel="noopener noreferrer">Abrir</a>
            <button type="button" className={styles.mini} onClick={() => void hacer(async () => { await navigator.clipboard.writeText(link.url); toast('Enlace copiado.', 'success') })}>Copiar</button>
          </div>
        </>
      )}
    </div>
  )
}

/** Nombres de la salida y la meta de La Ruta. Vacío = el sitio dice "Salida" / "Meta" a secas. */
function Extremos({ evento }: { evento: DatosPatrocinio['evento'] }) {
  const { toast } = useToast()
  const guardar = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    try {
      await api(`/api/evento/${evento.id}`, 'PATCH', { salida_nombre: texto(d, 'salida') || null, meta_nombre: texto(d, 'meta') || null })
      toast('Salida y meta guardadas.', 'success')
    } catch (err) {
      toast(mensajeDe(err), 'error')
    }
  }
  return (
    <form className={styles.card} onSubmit={e => void guardar(e)} data-testid="form-extremos">
      <span className={config.label}>Salida y meta</span>
      <p className={styles.suave}>Los nombres que se leen en La Ruta y en el perfil. Vacíos, el sitio dice “Salida” y “Meta”.</p>
      <Input id="ex-salida" name="salida" label="Nombre de la salida (opcional)" maxLength={60} defaultValue={evento.salida_nombre ?? ''} />
      <Input id="ex-meta" name="meta" label="Nombre de la meta (opcional)" maxLength={60} defaultValue={evento.meta_nombre ?? ''} />
      <div className={config.saveRow}><Button type="submit">Guardar</Button></div>
    </form>
  )
}

function Imagenes({ eventoId }: { eventoId: number }) {
  const { toast } = useToast()
  const [rutas, setRutas] = useState<Partial<Record<TipoImagen, string>>>({})
  const cargar = useCallback(async (): Promise<void> => {
    const r = await api<{ imagenes: Partial<Record<TipoImagen, string>> | null }>(`/api/evento/${eventoId}/imagenes`)
    setRutas(r.imagenes ?? {})
  }, [eventoId])
  useEffect(() => { cargar().catch(() => undefined) }, [cargar])
  const hacer = async (accion: () => Promise<unknown>, listo: string): Promise<void> => {
    try { await accion(); await cargar(); toast(listo, 'success') } catch (err) { toast(mensajeDe(err), 'error') }
  }
  return (
    <div className={styles.card}>
      <span className={config.label}>Imágenes del sitio</span>
      <p className={styles.suave}>Sin imagen, el sitio muestra “Muy pronto”. PNG, JPG o WebP, hasta 6 MB.</p>
      {IMAGENES.map(({ tipo, label }) => (
        <div key={tipo} className={styles.grupo}>
          <label className={config.label} htmlFor={`img-${tipo}`}>{label}</label>
          {rutas[tipo]
            // eslint-disable-next-line @next/next/no-img-element
            ? <img className={styles.logoPrevio} src={rutas[tipo]} alt={label} />
            : <p className={styles.suave}>Sin imagen.</p>}
          <input id={`img-${tipo}`} type="file" accept="image/png,image/jpeg,image/webp" className={styles.archivo} onChange={e => {
            const file = e.target.files?.[0]
            if (!file) return
            const form = new FormData()
            form.append('tipo', tipo)
            form.append('file', file)
            e.target.value = ''
            void hacer(() => api(`/api/evento/${eventoId}/imagenes`, 'POST', form), 'Imagen guardada.')
          }} />
          {rutas[tipo] && <button type="button" className={styles.miniPeligro} onClick={() => void hacer(() => api(`/api/evento/${eventoId}/imagenes?tipo=${tipo}`, 'DELETE'), 'Imagen quitada.')}>Quitar</button>}
        </div>
      ))}
    </div>
  )
}

function PuntoForm({ datos, punto, onListo }: { datos: DatosPatrocinio; punto: PuntoDTO | null; onListo: () => Promise<void> }) {
  const { toast } = useToast()
  const base = `/api/evento/${datos.evento.id}/puntos`
  const [marcas, setMarcas] = useState<number[]>(punto?.marcas.map(m => m.patrocinio_id) ?? [])
  const [principal, setPrincipal] = useState<number | null>(punto?.marcas.find(m => m.principal)?.patrocinio_id ?? null)
  const elegibles = datos.patrocinios.filter(p => p.estado !== 'rechazado' && p.estado !== 'retirado')
  const alternar = (id: number): void => {
    setMarcas(l => (l.includes(id) ? l.filter(x => x !== id) : [...l, id]))
    if (principal === id) setPrincipal(null)
  }
  const guardar = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const ref = texto(d, 'referencia')
    const body = {
      nombre: texto(d, 'nombre'), km: Number(texto(d, 'km')), lugar: texto(d, 'lugar'), referencia: ref || null,
      servicios: SERVICIOS.filter(s => d.has(`srv-${s.id}`)).map(s => s.id), visible: d.has('visible'),
    }
    try {
      const r = await api<{ punto: PuntoDTO }>(punto ? `${base}/${punto.id}` : base, punto ? 'PATCH' : 'POST', body)
      await api(`${base}/${r.punto.id}/marcas`, 'PUT', { patrocinio_ids: marcas, principal_id: principal })
      await onListo()
      toast('Punto guardado.', 'success')
    } catch (err) {
      toast(mensajeDe(err), 'error')
    }
  }
  return (
    <form className={styles.card} onSubmit={e => void guardar(e)}>
      <Input id="pt-nombre" name="nombre" label="Nombre" required maxLength={60} defaultValue={punto?.nombre} />
      <Input id="pt-km" name="km" label="Kilómetro" type="number" min="0" step="0.1" required defaultValue={punto?.km} />
      <Input id="pt-lugar" name="lugar" label="Lugar" required maxLength={120} defaultValue={punto?.lugar} />
      <Input id="pt-ref" name="referencia" label="Referencia (opcional)" maxLength={200} defaultValue={punto?.referencia ?? ''} />
      <span className={config.label}>Servicios</span>
      {SERVICIOS.map(s => <Casilla key={s.id} name={`srv-${s.id}`} defaultChecked={punto?.servicios.includes(s.id)}>{s.label}</Casilla>)}
      <Casilla name="visible" defaultChecked={punto?.visible}>Visible en el sitio</Casilla>
      <span className={config.label}>Marcas del punto</span>
      {elegibles.length === 0 && <p className={styles.suave}>Aún no hay patrocinantes cargados.</p>}
      {elegibles.map(p => (
        <div key={p.id} className={styles.acciones}>
          <label className={styles.casilla}>
            <input type="checkbox" checked={marcas.includes(p.id)} onChange={() => alternar(p.id)} />
            <span>{p.empresa}</span>
          </label>
          {marcas.includes(p.id) && (
            <button type="button" className={principal === p.id ? styles.miniPrimario : styles.mini} onClick={() => setPrincipal(principal === p.id ? null : p.id)}>
              {principal === p.id ? 'Principal' : 'Hacer principal'}
            </button>
          )}
        </div>
      ))}
      <div className={config.saveRow}><Button type="submit">Guardar punto</Button></div>
    </form>
  )
}

function Puntos({ datos }: { datos: DatosPatrocinio }) {
  const { toast } = useToast()
  const base = `/api/evento/${datos.evento.id}/puntos`
  const [lista, setLista] = useState<PuntoDTO[]>([])
  const [editando, setEditando] = useState<PuntoDTO | 'nuevo' | null>(null)
  const cargar = useCallback(async (): Promise<void> => {
    const r = await api<{ puntos: PuntoDTO[] }>(base)
    setLista(r.puntos)
    setEditando(null)
  }, [base])
  useEffect(() => { cargar().catch(err => toast(mensajeDe(err), 'error')) }, [cargar, toast])
  const accion = async (fn: () => Promise<unknown>): Promise<void> => {
    try { await fn(); await cargar() } catch (err) { toast(mensajeDe(err), 'error') }
  }
  const mover = (i: number, d: -1 | 1): Promise<void> => {
    const ids = lista.map(p => p.id)
    ;[ids[i], ids[i + d]] = [ids[i + d], ids[i]]
    return accion(() => api(`${base}/orden`, 'PUT', { ids }))
  }
  return (
    <div>
      <div className={styles.barra}><Button onClick={() => setEditando('nuevo')}>Nuevo punto</Button></div>
      {lista.length === 0 && <p className={config.pageSubtitle}>Todavía no hay puntos de hidratación.</p>}
      <div className={styles.grid}>
        {lista.map((p, i) => (
          <article key={p.id} className={styles.card} data-testid="punto-panel">
            <header className={styles.cardCab}><strong>Km {p.km} · {p.nombre}</strong><span className={styles.suave}>{p.visible ? 'Visible' : 'Oculto'}</span></header>
            <p className={styles.suave}>{p.lugar}{p.marcas.length ? ` · ${p.marcas.length} marca(s)` : ''}</p>
            <div className={styles.acciones}>
              <button type="button" className={styles.mini} disabled={i === 0} aria-label="Subir" onClick={() => void mover(i, -1)}>Subir</button>
              <button type="button" className={styles.mini} disabled={i === lista.length - 1} aria-label="Bajar" onClick={() => void mover(i, 1)}>Bajar</button>
              <button type="button" className={styles.mini} onClick={() => setEditando(p)}>Editar</button>
              <button type="button" className={styles.miniPeligro} onClick={() => void accion(() => api(`${base}/${p.id}`, 'DELETE'))}>Quitar</button>
            </div>
          </article>
        ))}
      </div>
      {editando && <PuntoForm key={editando === 'nuevo' ? 'nuevo' : editando.id} datos={datos} punto={editando === 'nuevo' ? null : editando} onListo={cargar} />}
    </div>
  )
}

/** Pestaña "Sitio": vista previa, imágenes y puntos de hidratación del diseño VDV 2027. */
export function Sitio({ datos }: { datos: DatosPatrocinio }) {
  return (
    <div>
      <div className={styles.grid}>
        <VistaPrevia eventoId={datos.evento.id} />
        <Imagenes eventoId={datos.evento.id} />
        <Extremos evento={datos.evento} />
      </div>
      <h3 className={config.pageTitle}>Puntos de hidratación</h3>
      <Puntos datos={datos} />
    </div>
  )
}
