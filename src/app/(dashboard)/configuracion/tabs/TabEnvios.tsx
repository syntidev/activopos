'use client'

import { confirmAction } from '@/context/ConfirmContext'
import { useEffect, useState } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Plus, Trash2, Truck, Pencil, Eye, EyeOff, ChevronLeft, ChevronRight, MoreHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { FilaSwitch } from '@/components/ui/Seccion'
import { BarraBusqueda } from '@/components/ui/Busqueda'
import { EmptyState } from '@/components/ui/EmptyState'
import { useToast } from '@/components/ui/Toast'
import { matchesSearch } from '@/app/(dashboard)/reservas/format'
import { SHIPPING_KINDS } from '@/types/shipping'
import type { ShippingKind, ShippingMethodDTO } from '@/types/shipping'
import styles from '../configuracion.module.css'
import m from './Entidades.module.css'

interface Props { businessId: number }

interface MethodRow {
  id:              number
  code:            string
  label:           string
  kind:            ShippingKind
  requires_branch: boolean
  instructions:    string
  active:          boolean
  sort_order:      number
}

/** Lo que se edita en el Modal. id null = método nuevo. */
type Borrador = Omit<MethodRow, 'id'> & { id: number | null; codeTouched: boolean }

const KIND_LABEL: Record<ShippingKind, string> = {
  pickup:         'Retiro en tienda',
  delivery:       'Delivery',
  carrier:        'Encomienda a domicilio',
  carrier_branch: 'Encomienda a oficina',
}

interface ApiError { error?: string }

const toRow = (d: ShippingMethodDTO): MethodRow => ({
  id: d.id, code: d.code, label: d.label, kind: d.kind, requires_branch: d.requires_branch,
  instructions: d.instructions ?? '', active: d.active, sort_order: d.sort_order,
})

/** Código interno a partir del nombre (a-z, 0-9, _ y -), igual que la validación del servidor. */
const toCode = (s: string): string => s.trim().toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)

const coincide = (r: MethodRow, q: string): boolean =>
  matchesSearch({ ticket_number: r.label, cliente_nombre: `${KIND_LABEL[r.kind]} ${r.code}`, cliente_telefono: null }, q)

// Configuración > Envíos: CRUD de /api/shipping-methods (la escritura es solo admin: el
// servidor responde 403 al cajero, y la página de Configuración ya redirige al cajero).
// Grilla de cards compactas; activo y orden se guardan al instante; el resto se edita en un Modal.
export function TabEnvios({ businessId: _b }: Props) {
  const { toast } = useToast()
  const [rows, setRows]         = useState<MethodRow[]>([])
  const [loading, setLoading]   = useState(true)
  const [busyId, setBusyId]     = useState<number | null>(null)
  const [q, setQ]               = useState('')
  const [borrador, setBorrador] = useState<Borrador | null>(null)
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    const ctrl = new AbortController()
    fetch('/api/shipping-methods', { cache: 'no-store', signal: ctrl.signal })
      .then(r => r.ok ? r.json() : Promise.reject(new Error('http')))
      .then((j: { methods: ShippingMethodDTO[] }) => setRows(j.methods.map(toRow)))
      .catch(() => { if (!ctrl.signal.aborted) toast('No se pudieron cargar los métodos de envío.', 'error') })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false) })
    return () => ctrl.abort()
  }, [toast])

  async function patch(id: number, body: Partial<Omit<MethodRow, 'id' | 'code' | 'instructions'>> & { instructions?: string | null }): Promise<ShippingMethodDTO | null> {
    const res = await fetch(`/api/shipping-methods/${id}`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    })
    const data = await res.json().catch(() => null) as ({ method?: ShippingMethodDTO } & ApiError) | null
    if (!res.ok || !data?.method) {
      toast(data?.error ?? (res.status === 403 ? 'Solo un administrador puede editar los envíos.' : 'No se pudo guardar el método.'), 'error')
      return null
    }
    return data.method
  }

  async function guardarBorrador(): Promise<void> {
    if (!borrador) return
    const b = borrador
    if (!b.label.trim()) { toast('Escribe el nombre del método.', 'error'); return }
    if (b.id === null && b.code.trim().length < 2) { toast('El código necesita al menos 2 caracteres.', 'error'); return }
    setGuardando(true)
    try {
      const body = {
        label: b.label.trim(), kind: b.kind, requires_branch: b.requires_branch,
        active: b.active, sort_order: b.sort_order, instructions: b.instructions.trim() || null,
      }
      if (b.id === null) {
        const res = await fetch('/api/shipping-methods', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ code: b.code.trim(), ...body }),
        })
        const data = await res.json().catch(() => null) as ({ method?: ShippingMethodDTO } & ApiError) | null
        if (!res.ok || !data?.method) {
          toast(data?.error ?? (res.status === 403 ? 'Solo un administrador puede editar los envíos.' : 'No se pudo crear el método.'), 'error')
          return
        }
        const creado = toRow(data.method)
        setRows(prev => [...prev, creado])
        toast('Método creado.', 'success')
      } else {
        const id = b.id
        const actualizado = await patch(id, body)
        if (!actualizado) return
        setRows(prev => prev.map(x => x.id === id ? toRow(actualizado) : x))
        toast('Método guardado.', 'success')
      }
      setBorrador(null)
    } catch {
      toast('Error de conexión al guardar.', 'error')
    } finally {
      setGuardando(false)
    }
  }

  async function toggleActivo(r: MethodRow): Promise<void> {
    setBusyId(r.id)
    try {
      const actualizado = await patch(r.id, { active: !r.active })
      if (!actualizado) return
      setRows(prev => prev.map(x => x.id === r.id ? toRow(actualizado) : x))
      toast(actualizado.active ? 'Método visible en el carrito.' : 'Método oculto del carrito.', 'success')
    } catch {
      toast('Error de conexión al guardar.', 'error')
    } finally {
      setBusyId(null)
    }
  }

  /** Intercambia con el vecino y re-numera 0..n; solo se guardan los que cambiaron. */
  async function move(id: number, dir: -1 | 1): Promise<void> {
    const idx = rows.findIndex(r => r.id === id)
    const swapIdx = idx + dir
    if (idx < 0 || swapIdx < 0 || swapIdx >= rows.length) return
    const next = rows.slice()
    ;[next[idx], next[swapIdx]] = [next[swapIdx], next[idx]]
    const renumerada = next.map((r, i) => ({ ...r, sort_order: i }))
    const cambiadas = renumerada.filter(r => rows.find(p => p.id === r.id)?.sort_order !== r.sort_order)
    setRows(renumerada)
    setBusyId(id)
    try {
      const res = await Promise.all(cambiadas.map(r => patch(r.id, { sort_order: r.sort_order })))
      if (res.every(Boolean)) toast('Orden guardado.', 'success')
    } catch {
      toast('Error de conexión al guardar.', 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function remove(r: MethodRow): Promise<void> {
    if (!(await confirmAction({ title: 'Eliminar método de envío', message: `¿Eliminar el método "${r.label}"?`, confirmLabel: 'Eliminar método' }))) return
    setBusyId(r.id)
    try {
      const res = await fetch(`/api/shipping-methods/${r.id}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json().catch(() => null) as ApiError | null
        // 409 = tiene pedidos: el servidor pide desactivarlo en vez de borrarlo.
        toast(data?.error ?? 'No se pudo eliminar el método.', 'error')
        return
      }
      setRows(prev => prev.filter(x => x.id !== r.id))
      toast('Método eliminado.', 'success')
    } catch {
      toast('Error de conexión al eliminar.', 'error')
    } finally {
      setBusyId(null)
    }
  }

  const abrirNuevo = (): void => setBorrador({
    id: null, code: '', codeTouched: false, label: '', kind: 'carrier_branch', requires_branch: true,
    instructions: '', active: true, sort_order: rows.length,
  })
  const abrirEditar = (r: MethodRow): void => setBorrador({ ...r, codeTouched: true })

  const buscando = q.trim().length > 0
  const lista = buscando ? rows.filter(r => coincide(r, q)) : rows

  return (
    <div className={styles.configSection} data-testid="envios-tab">
      <div className={m.cabecera}>
        <div>
          <h2 className={styles.pageTitle}>Envíos</h2>
          <p className={styles.pageSubtitle}>
            Cómo puede recibir su pedido el cliente que compra en tu catálogo. Sin métodos activos, el envío funciona como antes.
          </p>
        </div>
        <Button variant="primary" leftIcon={<Plus size={16} aria-hidden="true" />} onClick={abrirNuevo} className={m.agregarEscritorio} data-testid="envios-add">
          Agregar método
        </Button>
      </div>

      <BarraBusqueda
        valor={q}
        onChange={setQ}
        placeholder="Buscar método de envío…"
        ariaLabel="Buscar método de envío"
        accion={{ texto: 'Agregar método', icono: <Plus size={16} aria-hidden="true" />, onClick: abrirNuevo, soloMovil: true }}
      />

      {loading ? (
        <p className={styles.pageSubtitle}>Cargando…</p>
      ) : lista.length === 0 ? (
        <EmptyState
          icon={Truck}
          title={buscando ? 'Ningún método coincide' : 'Aún no tienes métodos de envío'}
          description={buscando ? 'Prueba con otra palabra.' : 'Agrega retiro en tienda, delivery o encomienda.'}
        />
      ) : (
        <>
          {buscando && <p className={m.aviso}>Para cambiar el orden, borra la búsqueda.</p>}
          <ul className={m.grilla} aria-label="Métodos de envío">
            {lista.map(r => {
              const pos = rows.findIndex(x => x.id === r.id)
              const busy = busyId === r.id
              return (
                <li key={r.id} className={`${m.card} ${r.active ? '' : m.oculta}`} data-testid={`envios-method-${r.code}`}>
                  <div className={m.cuerpo}>
                    <span className={m.logo} aria-hidden="true"><Truck size={18} /></span>
                    <span className={m.textos}>
                      <span className={m.nombre}>{r.label}</span>
                      <span className={m.termino}>{KIND_LABEL[r.kind]}</span>
                      {!r.active && <span className={m.estado}>Inactivo</span>}
                    </span>
                  </div>
                  <div className={m.acciones}>
                    <Button variant="ghost" size="sm" className={`${m.icono} ${m.flecha}`} onClick={() => void move(r.id, -1)} disabled={buscando || pos === 0 || busy} aria-label={`Mover ${r.label} antes`}>
                      <ChevronLeft size={16} aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="sm" className={`${m.icono} ${m.flecha}`} onClick={() => void move(r.id, 1)} disabled={buscando || pos === rows.length - 1 || busy} aria-label={`Mover ${r.label} después`}>
                      <ChevronRight size={16} aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="sm" className={m.icono} onClick={() => void toggleActivo(r)} disabled={busy} aria-pressed={!r.active} aria-label={r.active ? `Desactivar ${r.label}` : `Activar ${r.label}`} data-testid="envios-active-toggle">
                      {r.active ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
                    </Button>
                    <Menu.Root>
                      <Menu.Trigger asChild>
                        <Button variant="ghost" size="sm" className={m.icono} disabled={busy} aria-label={`Más acciones de ${r.label}`}>
                          <MoreHorizontal size={16} aria-hidden="true" />
                        </Button>
                      </Menu.Trigger>
                      <Menu.Portal>
                        <Menu.Content className={m.menu} align="end" sideOffset={4}>
                          <Menu.Item className={m.menuItem} onSelect={() => abrirEditar(r)}>
                            <Pencil size={15} aria-hidden="true" /> Editar
                          </Menu.Item>
                          <Menu.Item className={`${m.menuItem} ${m.soloMovil}`} disabled={buscando || pos === 0} onSelect={() => void move(r.id, -1)}>
                            <ChevronLeft size={15} aria-hidden="true" /> Mover antes
                          </Menu.Item>
                          <Menu.Item className={`${m.menuItem} ${m.soloMovil}`} disabled={buscando || pos === rows.length - 1} onSelect={() => void move(r.id, 1)}>
                            <ChevronRight size={15} aria-hidden="true" /> Mover después
                          </Menu.Item>
                          <Menu.Item className={`${m.menuItem} ${m.menuPeligro}`} onSelect={() => void remove(r)} data-testid="envios-delete">
                            <Trash2 size={15} aria-hidden="true" /> Eliminar
                          </Menu.Item>
                        </Menu.Content>
                      </Menu.Portal>
                    </Menu.Root>
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}

      <Modal
        open={borrador !== null}
        onClose={() => setBorrador(null)}
        title={borrador?.id === null ? 'Agregar método de envío' : 'Editar método de envío'}
        size="sm"
        footer={(
          <>
            <Button variant="secondary" onClick={() => setBorrador(null)} disabled={guardando}>Cancelar</Button>
            <Button variant="primary" onClick={() => void guardarBorrador()} loading={guardando} data-testid="envios-save">Guardar</Button>
          </>
        )}
      >
        {borrador && (
          <div className={m.form}>
            <Input
              label="Nombre que ve el cliente"
              data-testid="envios-label"
              value={borrador.label}
              onChange={e => {
                const label = e.target.value
                setBorrador({ ...borrador, label, code: borrador.codeTouched ? borrador.code : toCode(label) })
              }}
              maxLength={60}
            />
            <div className={styles.fieldGroup}>
              <label className={styles.label} htmlFor="envios-kind">Tipo</label>
              {/* ui-ok: selector nativo de 4 opciones fijas; src/components/ui no tiene Select */}
              <select
                id="envios-kind"
                data-testid="envios-kind"
                className={styles.select}
                value={borrador.kind}
                onChange={e => setBorrador({ ...borrador, kind: e.target.value as ShippingKind })}
              >
                {SHIPPING_KINDS.map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
            </div>
            <Input
              label="Instrucciones para el cliente (opcional)"
              data-testid="envios-instructions"
              value={borrador.instructions}
              onChange={e => setBorrador({ ...borrador, instructions: e.target.value })}
              maxLength={300}
            />
            <FilaSwitch
              etiqueta="Pide la oficina de destino"
              ayuda="El cliente indica la sucursal de la encomienda en su dirección."
              activo={borrador.requires_branch}
              onChange={v => setBorrador({ ...borrador, requires_branch: v })}
            />
            {borrador.id === null && (
              <Input
                label="Código interno"
                hint="Se arma solo con el nombre. No se puede cambiar después."
                data-testid="envios-code"
                value={borrador.code}
                onChange={e => setBorrador({ ...borrador, code: e.target.value.toLowerCase(), codeTouched: true })}
                maxLength={40}
              />
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
