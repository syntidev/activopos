'use client'

import { useState } from 'react'
import { MessageCircle, Plus, Search } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { whatsappUrl } from '@/lib/whatsapp-message'
import { matchesSearch } from '@/app/(dashboard)/reservas/format'
import type { PatrocinioDTO } from '@/types/patrocinios'
import config from '../../configuracion.module.css'
import { Casilla, EstadoPatrocinio, FormModal, Monto, Selector, api, mensajeDe, texto, type DatosPatrocinio } from './comun'
import { MotivoModal, PagoModal } from './Pagos'
import styles from './tabEvento.module.css'

const base = (datos: DatosPatrocinio, id: number): string => `/api/evento/${datos.evento.id}/patrocinios/${id}`

/** Alta (p null) o edición. Paquete, modalidad y precio solo se cambian antes del primer pago. */
function FichaModal({ datos, p, onClose }: { datos: DatosPatrocinio; p: PatrocinioDTO | null; onClose: () => void }) {
  const ventaAbierta = !p || p.estado === 'solicitud' || p.estado === 'pendiente_pago'
  return (
    <FormModal
      title={p ? `Editar ${p.empresa}` : 'Nuevo patrocinante'}
      confirmar="Guardar"
      onClose={onClose}
      onSubmit={async d => {
        const url = texto(d, 'url_destino')
        const precio = texto(d, 'precio_usd')
        const nivel = texto(d, 'nivel_id')
        const body = {
          empresa:         texto(d, 'empresa'),
          contacto_nombre: texto(d, 'contacto_nombre'),
          telefono:        texto(d, 'telefono'),
          email:           texto(d, 'email') || null,
          rif:             texto(d, 'rif') || null,
          url_destino:     url ? (/^https?:\/\//i.test(url) ? url : `https://${url}`) : null,
          frase:           texto(d, 'frase') || null,
          pide_diseno:     d.has('pide_diseno'),
          ...(ventaAbierta ? {
            nivel_id:  nivel ? Number(nivel) : null,
            modalidad: texto(d, 'modalidad'),
            // Sin tocarlo, el servidor toma el precio del paquete elegido.
            ...(precio && (!p || !nivel || Number(precio) !== p.precio_usd) ? { precio_usd: Number(precio) } : {}),
          } : {}),
        }
        await api(p ? base(datos, p.id) : `/api/evento/${datos.evento.id}/patrocinios`, p ? 'PATCH' : 'POST', body)
        await datos.recargar()
      }}
    >
      <Input id="pat-empresa" name="empresa" label="Empresa" required maxLength={120} defaultValue={p?.empresa} />
      <Input id="pat-contacto" name="contacto_nombre" label="Persona de contacto" required maxLength={120} defaultValue={p?.contacto_nombre} />
      <Input id="pat-telefono" name="telefono" label="Teléfono (WhatsApp)" type="tel" required maxLength={30} defaultValue={p?.telefono} placeholder="0414-1234567" />
      <Input id="pat-email" name="email" label="Correo (opcional)" type="email" maxLength={160} defaultValue={p?.email ?? ''} />
      <Input id="pat-rif" name="rif" label="RIF (opcional)" maxLength={20} defaultValue={p?.rif ?? ''} />
      <Input id="pat-url" name="url_destino" label="Web o Instagram (opcional)" maxLength={490} defaultValue={p?.url_destino ?? ''} hint="Al tocar su cuadro, la gente llega aquí." />
      <Input id="pat-frase" name="frase" label="Frase corta (opcional)" maxLength={80} defaultValue={p?.frase ?? ''} hint="Solo se muestra en el cuadro grande." />
      {ventaAbierta && (
        <>
          <Selector label="Paquete" name="nivel_id" defaultValue={p?.nivel_id ?? ''}>
            <option value="">Sin paquete (venta suelta)</option>
            {datos.niveles.map(n => <option key={n.id} value={n.id}>{n.nombre}</option>)}
          </Selector>
          <Selector label="Forma de pago" name="modalidad" defaultValue={p?.modalidad ?? 'temporada'}>
            <option value="temporada">Temporada completa (un pago)</option>
            <option value="mensual">Mensual (una cuota por mes)</option>
          </Selector>
          <Input id="pat-precio" name="precio_usd" label="Precio acordado (USD)" type="number" min="0" step="0.01" inputMode="decimal" defaultValue={p?.precio_usd} hint="Si cambias paquete o forma de pago sin tocarlo, se usa el del paquete." />
        </>
      )}
      <Casilla name="pide_diseno" defaultChecked={p?.pide_diseno}>No tiene logo y quiere que se lo diseñemos</Casilla>
    </FormModal>
  )
}

/** Logo y lo que compró (con entrega de lo físico). */
function DetalleModal({ datos, p, onClose }: { datos: DatosPatrocinio; p: PatrocinioDTO; onClose: () => void }) {
  const { toast } = useToast()
  const hacer = async (accion: () => Promise<unknown>, listo: string): Promise<void> => {
    try {
      await accion()
      await datos.recargar()
      toast(listo, 'success')
    } catch (err) {
      toast(mensajeDe(err), 'error')
    }
  }
  const libres = datos.activos.filter(a => a.activo && !p.activos.some(x => x.activo_id === a.id))
  const cerrado = p.estado === 'rechazado' || p.estado === 'retirado'
  return (
    <Modal open onClose={onClose} title={p.empresa}>
      <div className={config.formFields}>
        <div className={config.fieldGroup}>
          <label className={config.label} htmlFor="pat-logo">Logo (PNG, JPG o WebP, hasta 2 MB)</label>
          {p.logo_path
            // eslint-disable-next-line @next/next/no-img-element
            ? <img className={styles.logoPrevio} src={p.logo_path} alt={`Logo de ${p.empresa}`} />
            : <p className={styles.suave}>Sin logo: en el sitio se muestra el nombre.</p>}
          <input
            id="pat-logo"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className={styles.archivo}
            onChange={e => {
              const file = e.target.files?.[0]
              if (!file) return
              const form = new FormData()
              form.append('file', file)
              e.target.value = ''
              void hacer(() => api(`${base(datos, p.id)}/logo`, 'POST', form), 'Logo guardado.')
            }}
          />
        </div>
        {!cerrado && (
          <form className={config.fieldGroup} onSubmit={e => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            const on = f.has('publicado')
            void hacer(() => api(`${base(datos, p.id)}/publicacion`, 'POST', on
              ? { publicado: true, nota: texto(f, 'nota'), ...(texto(f, 'hasta') ? { hasta: texto(f, 'hasta') } : {}) }
              : { publicado: false }), 'Publicación guardada.')
          }}>
            <span className={config.label}>Publicar por acuerdo del organizador</span>
            <Casilla name="publicado" defaultChecked={p.publicado_organizador}>Mostrar su logo sin pago registrado</Casilla>
            <Input id="pat-pub-hasta" name="hasta" label="Hasta (opcional)" type="date" defaultValue={p.publicado_hasta ?? ''} hint="Sin fecha: 15 días después del evento." />
            <Input id="pat-pub-nota" name="nota" label="Nota (quién lo autorizó)" maxLength={200} defaultValue={p.publicado_nota ?? ''} />
            <Button type="submit">Guardar publicación</Button>
          </form>
        )}
        <div className={config.fieldGroup}>
          <span className={config.label}>Lo que compró</span>
          {p.activos.length === 0 && <p className={styles.suave}>Nada asignado todavía.</p>}
          <ul className={styles.pagos}>
            {p.activos.map(a => (
              <li key={a.activo_id}>
                <div>
                  <strong>{a.nombre}</strong>
                  <span className={styles.suave}>
                    {a.tipo === 'web' ? 'En el sitio' : a.estado_entrega === 'entregado' ? 'Físico · entregado' : 'Físico · por entregar'}
                  </span>
                </div>
                {a.tipo === 'fisico' && (
                  <button type="button" className={styles.mini} onClick={() => void hacer(() => api(`${base(datos, p.id)}/activos/${a.activo_id}`, 'PATCH', { estado_entrega: a.estado_entrega === 'entregado' ? 'pendiente' : 'entregado' }), 'Entrega actualizada.')}>
                    {a.estado_entrega === 'entregado' ? 'Marcar pendiente' : 'Marcar entregado'}
                  </button>
                )}
                {a.suelto && (
                  <button type="button" className={styles.mini} onClick={() => void hacer(() => api(`${base(datos, p.id)}/activos/${a.activo_id}`, 'DELETE'), 'Activo quitado.')}>Quitar</button>
                )}
              </li>
            ))}
          </ul>
          {!cerrado && libres.length > 0 && (
            <Selector
              label="Agregar un activo suelto"
              value=""
              onChange={e => { if (e.target.value) void hacer(() => api(`${base(datos, p.id)}/activos`, 'POST', { activo_id: Number(e.target.value) }), 'Activo agregado.') }}
            >
              <option value="">Elegir…</option>
              {libres.map(a => <option key={a.id} value={a.id}>{a.nombre}</option>)}
            </Selector>
          )}
        </div>
      </div>
    </Modal>
  )
}

type Abierto =
  | { tipo: 'ficha'; p: PatrocinioDTO | null }
  | { tipo: 'detalle' | 'pago' | 'rechazar' | 'retirar'; p: PatrocinioDTO }

export function Patrocinantes({ datos }: { datos: DatosPatrocinio }) {
  const { toast } = useToast()
  const [q, setQ] = useState('')
  const [abierto, setAbierto] = useState<Abierto | null>(null)
  const cerrar = (): void => setAbierto(null)

  const lista = datos.patrocinios.filter(p => matchesSearch(
    { ticket_number: p.empresa, cliente_nombre: `${p.contacto_nombre} ${p.email ?? ''} ${p.rif ?? ''}`, cliente_telefono: p.telefono },
    q,
  ))
  // El detalle se lee de la lista recargada, no de la copia con la que se abrió.
  const actual = abierto?.p ? datos.patrocinios.find(p => p.id === abierto.p?.id) ?? abierto.p : null

  const estado = async (p: PatrocinioDTO, body: { accion: string; motivo?: string }, listo: string): Promise<void> => {
    await api(`${base(datos, p.id)}/estado`, 'POST', body)
    await datos.recargar()
    toast(listo, 'success')
  }
  const avisarError = (err: unknown): void => toast(mensajeDe(err), 'error')

  return (
    <div>
      <div className={styles.barra}>
        <div className={styles.buscar}>
          <Input id="pat-buscar" aria-label="Buscar patrocinante" placeholder="Empresa, contacto o teléfono" leftIcon={<Search size={16} />} value={q} onChange={e => setQ(e.target.value)} maxLength={60} />
        </div>
        <Button leftIcon={<Plus size={16} />} onClick={() => setAbierto({ tipo: 'ficha', p: null })}>Nuevo patrocinante</Button>
      </div>

      {lista.length === 0 && <p className={config.pageSubtitle}>{q ? 'No hay patrocinantes con esa búsqueda.' : 'Todavía no hay patrocinantes.'}</p>}

      <div className={styles.grid}>
        {lista.map(p => {
          const wa = whatsappUrl(p.telefono, `Hola ${p.contacto_nombre}, te escribimos por el patrocinio de ${p.empresa} en ${datos.evento.nombre}.`)
          const conSaldo = p.estado === 'pendiente_pago' || ((p.estado === 'activo' || p.estado === 'vencido') && p.cuotas.some(c => c.saldo_usd > 0))
          return (
            <article key={p.id} className={styles.card} data-testid="patrocinante">
              <header className={styles.cardCab}><strong>{p.empresa}</strong><EstadoPatrocinio p={p} /></header>
              <p className={styles.suave}>{[p.nivel ?? 'Venta suelta', p.modalidad === 'mensual' ? 'mensual' : 'temporada', p.contacto_nombre].join(' · ')}</p>
              {p.pide_diseno && !p.logo_path && <p className={styles.suave}>Pide diseño de logo.</p>}
              {p.motivo_rechazo && <p className={styles.suave}>Motivo: {p.motivo_rechazo}</p>}
              <Monto usd={p.precio_usd} rate={datos.rate} />
              <div className={styles.acciones}>
                {p.estado === 'solicitud' && (
                  <button type="button" className={styles.miniPrimario} onClick={() => void estado(p, { accion: 'aprobar' }, 'Aprobado. Falta el pago.').catch(avisarError)}>Aprobar</button>
                )}
                {conSaldo && <button type="button" className={styles.miniPrimario} onClick={() => setAbierto({ tipo: 'pago', p })}>Registrar pago</button>}
                <button type="button" className={styles.mini} onClick={() => setAbierto({ tipo: 'detalle', p })}>Logo y activos</button>
                <button type="button" className={styles.mini} onClick={() => setAbierto({ tipo: 'ficha', p })}>Editar</button>
                {wa && <a className={styles.mini} href={wa} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} aria-hidden="true" />WhatsApp</a>}
                {(p.estado === 'solicitud' || p.estado === 'pendiente_pago') && <button type="button" className={styles.miniPeligro} onClick={() => setAbierto({ tipo: 'rechazar', p })}>Rechazar</button>}
                {p.estado === 'activo' && <button type="button" className={styles.miniPeligro} onClick={() => setAbierto({ tipo: 'retirar', p })}>Retirar</button>}
              </div>
            </article>
          )
        })}
      </div>

      {abierto?.tipo === 'ficha' && <FichaModal datos={datos} p={abierto.p} onClose={cerrar} />}
      {abierto?.tipo === 'detalle' && actual && <DetalleModal datos={datos} p={actual} onClose={cerrar} />}
      {abierto?.tipo === 'pago' && <PagoModal datos={datos} patrocinio={abierto.p} cuota={abierto.p.cuotas.find(c => c.saldo_usd > 0) ?? null} onClose={cerrar} />}
      {abierto?.tipo === 'rechazar' && (
        <MotivoModal
          title={`Rechazar a ${abierto.p.empresa}`}
          confirmar="Rechazar"
          ayuda="No aparecerá en el sitio. El motivo queda guardado para el equipo."
          onClose={cerrar}
          onSubmit={motivo => estado(abierto.p, { accion: 'rechazar', motivo }, 'Patrocinio rechazado.')}
        />
      )}
      <ConfirmDialog
        open={abierto?.tipo === 'retirar'}
        title="Retirar patrocinante"
        message={`${abierto?.p?.empresa ?? ''} deja de verse en el sitio de inmediato. Los pagos registrados se conservan.`}
        confirmLabel="Retirar"
        onCancel={cerrar}
        onConfirm={() => {
          if (!abierto?.p) return
          void estado(abierto.p, { accion: 'retirar' }, 'Patrocinante retirado.').catch(avisarError)
          cerrar()
        }}
      />
    </div>
  )
}
