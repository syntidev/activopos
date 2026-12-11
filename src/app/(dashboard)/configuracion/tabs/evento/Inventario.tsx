'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input } from '@/components/ui/Input'
import { useToast } from '@/components/ui/Toast'
import type { ActivoDTO, NivelDTO } from '@/types/patrocinios'
import config from '../../configuracion.module.css'
import { Casilla, Etiqueta, FormModal, Monto, Selector, UBICACION_LABEL, api, mensajeDe, texto, type DatosPatrocinio } from './comun'
import styles from './tabEvento.module.css'

const TAMANO = { grande: 'Cuadro grande', mediano: 'Cuadro mediano', pequeno: 'Cuadro pequeño' } as const

function ActivoModal({ datos, a, onClose }: { datos: DatosPatrocinio; a: ActivoDTO | null; onClose: () => void }) {
  const [tipo, setTipo] = useState<'web' | 'fisico'>(a?.tipo ?? 'web')
  const url = `/api/evento/${datos.evento.id}/activos`
  return (
    <FormModal
      title={a ? 'Editar activo' : 'Nuevo activo'}
      confirmar="Guardar"
      onClose={onClose}
      onSubmit={async d => {
        await api(a ? `${url}/${a.id}` : url, a ? 'PATCH' : 'POST', {
          tipo,
          nombre:     texto(d, 'nombre'),
          ubicacion:  tipo === 'web' ? texto(d, 'ubicacion') : null,
          precio_usd: Number(texto(d, 'precio_usd')),
          cupos:      Number(texto(d, 'cupos')),
          activo:     d.has('activo'),
        })
        await datos.recargar()
      }}
    >
      <Selector label="Tipo" value={tipo} onChange={e => setTipo(e.target.value === 'fisico' ? 'fisico' : 'web')}>
        <option value="web">En el sitio web</option>
        <option value="fisico">Físico (maillot, carpa, pendón…)</option>
      </Selector>
      <Input id="act-nombre" name="nombre" label="Nombre" required maxLength={120} defaultValue={a?.nombre} />
      {tipo === 'web' && (
        <Selector label="Dónde se ve" name="ubicacion" defaultValue={a?.ubicacion ?? 'portada_oficial'}>
          {a?.ubicacion && !UBICACION_LABEL[a.ubicacion] && <option value={a.ubicacion}>{a.ubicacion}</option>}
          {Object.entries(UBICACION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Selector>
      )}
      <Input id="act-precio" name="precio_usd" label="Precio de referencia (USD)" type="number" min="0" step="0.01" inputMode="decimal" required defaultValue={a?.precio_usd} />
      <Input id="act-cupos" name="cupos" label="Cupos (cuántos se pueden vender)" type="number" min="1" max="1000" step="1" inputMode="numeric" required defaultValue={a?.cupos ?? 1} />
      <Casilla name="activo" defaultChecked={a?.activo ?? true}>Se está vendiendo</Casilla>
    </FormModal>
  )
}

export function Activos({ datos }: { datos: DatosPatrocinio }) {
  const { toast } = useToast()
  const [editar, setEditar] = useState<{ a: ActivoDTO | null } | null>(null)
  const [borrar, setBorrar] = useState<ActivoDTO | null>(null)

  return (
    <div>
      <div className={styles.barra}>
        <p className={styles.suave}>Lo que se puede vender, en el sitio y en físico.</p>
        <Button leftIcon={<Plus size={16} />} onClick={() => setEditar({ a: null })}>Nuevo activo</Button>
      </div>
      {(['web', 'fisico'] as const).map(tipo => {
        const lista = datos.activos.filter(a => a.tipo === tipo)
        return (
          <section key={tipo}>
            <h3 className={styles.subtitulo}>{tipo === 'web' ? 'En el sitio web' : 'Físicos'}</h3>
            {lista.length === 0 && <p className={config.pageSubtitle}>Todavía no hay activos aquí.</p>}
            <div className={styles.grid}>
              {lista.map(a => (
                <article key={a.id} className={styles.card} data-testid="activo">
                  <header className={styles.cardCab}>
                    <strong>{a.nombre}</strong>
                    {!a.activo ? <Etiqueta tono="neutro">Pausado</Etiqueta>
                      : a.ocupados >= a.cupos ? <Etiqueta tono="bien">Vendido</Etiqueta>
                      : <Etiqueta tono="info">Disponible</Etiqueta>}
                  </header>
                  {a.ubicacion && <p className={styles.suave}>{UBICACION_LABEL[a.ubicacion] ?? a.ubicacion}</p>}
                  <p className={styles.suave}>Vendidos {a.ocupados} de {a.cupos} · quedan {Math.max(a.cupos - a.ocupados, 0)}</p>
                  <Monto usd={a.precio_usd} rate={datos.rate} />
                  <div className={styles.acciones}>
                    <button type="button" className={styles.mini} onClick={() => setEditar({ a })}>Editar</button>
                    <button type="button" className={styles.miniPeligro} onClick={() => setBorrar(a)}>Borrar</button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )
      })}
      {editar && <ActivoModal datos={datos} a={editar.a} onClose={() => setEditar(null)} />}
      <ConfirmDialog
        open={borrar !== null}
        title="Borrar activo"
        message={`Se borra "${borrar?.nombre ?? ''}" del inventario.`}
        confirmLabel="Borrar activo"
        onCancel={() => setBorrar(null)}
        onConfirm={() => {
          if (!borrar) return
          api(`/api/evento/${datos.evento.id}/activos/${borrar.id}`, 'DELETE')
            .then(datos.recargar)
            .catch((err: unknown) => toast(mensajeDe(err), 'error'))
          setBorrar(null)
        }}
      />
    </div>
  )
}

function NivelModal({ datos, n, onClose }: { datos: DatosPatrocinio; n: NivelDTO | null; onClose: () => void }) {
  const url = `/api/evento/${datos.evento.id}/niveles`
  return (
    <FormModal
      title={n ? 'Editar paquete' : 'Nuevo paquete'}
      confirmar="Guardar"
      onClose={onClose}
      onSubmit={async d => {
        const mensual = texto(d, 'precio_mensual_usd')
        await api(n ? `${url}/${n.id}` : url, n ? 'PATCH' : 'POST', {
          nombre:               texto(d, 'nombre'),
          precio_temporada_usd: Number(texto(d, 'precio_temporada_usd')),
          precio_mensual_usd:   mensual ? Number(mensual) : null,
          cupos_max:            Number(texto(d, 'cupos_max')),
          orden:                Number(texto(d, 'orden') || 0),
          tamano:               texto(d, 'tamano'),
          activo_ids:           d.getAll('activo_ids').map(Number),
        })
        await datos.recargar()
      }}
    >
      <Input id="niv-nombre" name="nombre" label="Nombre del paquete" required maxLength={80} defaultValue={n?.nombre} placeholder="Patrocinador oficial" />
      <Selector label="Tamaño del cuadro" name="tamano" defaultValue={n?.tamano ?? 'mediano'}>
        {Object.entries(TAMANO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </Selector>
      <Input id="niv-temporada" name="precio_temporada_usd" label="Precio de la temporada (USD)" type="number" min="0" step="0.01" inputMode="decimal" required defaultValue={n?.precio_temporada_usd} />
      <Input id="niv-mensual" name="precio_mensual_usd" label="Precio por mes (USD, opcional)" type="number" min="0" step="0.01" inputMode="decimal" defaultValue={n?.precio_mensual_usd ?? ''} />
      <Input id="niv-cupos" name="cupos_max" label="Cupos" type="number" min="1" max="1000" step="1" inputMode="numeric" required defaultValue={n?.cupos_max ?? 1} />
      <Input id="niv-orden" name="orden" label="Orden en el muro (0 va primero)" type="number" min="0" max="1000" step="1" inputMode="numeric" defaultValue={n?.orden ?? 0} />
      <fieldset className={styles.grupo}>
        <legend className={config.label}>Qué incluye</legend>
        {datos.activos.length === 0 && <p className={styles.suave}>Primero crea los activos.</p>}
        {datos.activos.map(a => (
          <Casilla key={a.id} name="activo_ids" value={String(a.id)} defaultChecked={n?.activo_ids.includes(a.id)}>{a.nombre}</Casilla>
        ))}
      </fieldset>
    </FormModal>
  )
}

export function Paquetes({ datos }: { datos: DatosPatrocinio }) {
  const { toast } = useToast()
  const [editar, setEditar] = useState<{ n: NivelDTO | null } | null>(null)
  const [borrar, setBorrar] = useState<NivelDTO | null>(null)

  return (
    <div>
      <div className={styles.barra}>
        <p className={styles.suave}>Cambiar un paquete no altera lo ya vendido.</p>
        <Button leftIcon={<Plus size={16} />} onClick={() => setEditar({ n: null })}>Nuevo paquete</Button>
      </div>
      {datos.niveles.length === 0 && <p className={config.pageSubtitle}>Todavía no hay paquetes.</p>}
      <div className={styles.grid}>
        {datos.niveles.map(n => (
          <article key={n.id} className={styles.card} data-testid="paquete">
            <header className={styles.cardCab}><strong>{n.nombre}</strong><Etiqueta tono="neutro">{TAMANO[n.tamano]}</Etiqueta></header>
            <p className={styles.suave}>Vendidos {n.ocupados} de {n.cupos_max}</p>
            <div className={styles.montos}>
              <div><span className={styles.suave}>Temporada</span><Monto usd={n.precio_temporada_usd} rate={datos.rate} /></div>
              {n.precio_mensual_usd !== null && <div><span className={styles.suave}>Por mes</span><Monto usd={n.precio_mensual_usd} rate={datos.rate} /></div>}
            </div>
            <p className={styles.suave}>{datos.activos.filter(a => n.activo_ids.includes(a.id)).map(a => a.nombre).join(', ') || 'Sin activos'}</p>
            <div className={styles.acciones}>
              <button type="button" className={styles.mini} onClick={() => setEditar({ n })}>Editar</button>
              <button type="button" className={styles.miniPeligro} onClick={() => setBorrar(n)}>Borrar</button>
            </div>
          </article>
        ))}
      </div>
      {editar && <NivelModal datos={datos} n={editar.n} onClose={() => setEditar(null)} />}
      <ConfirmDialog
        open={borrar !== null}
        title="Borrar paquete"
        message={`Se borra el paquete "${borrar?.nombre ?? ''}".`}
        confirmLabel="Borrar paquete"
        onCancel={() => setBorrar(null)}
        onConfirm={() => {
          if (!borrar) return
          api(`/api/evento/${datos.evento.id}/niveles/${borrar.id}`, 'DELETE')
            .then(datos.recargar)
            .catch((err: unknown) => toast(mensajeDe(err), 'error'))
          setBorrar(null)
        }}
      />
    </div>
  )
}
