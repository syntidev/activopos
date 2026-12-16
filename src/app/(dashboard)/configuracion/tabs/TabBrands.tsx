'use client'

import { confirmAction } from '@/context/ConfirmContext'
import { useEffect, useState } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Plus, Tag, Trash2, ChevronLeft, ChevronRight, Eye, EyeOff, MoreHorizontal, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { BarraBusqueda } from '@/components/ui/Busqueda'
import { EmptyState } from '@/components/ui/EmptyState'
import { useToast } from '@/components/ui/Toast'
import { ImageField } from '@/components/ui/ImageField'
import { matchesSearch } from '@/app/(dashboard)/reservas/format'
import styles from '../configuracion.module.css'
import m from './Entidades.module.css'

interface Props { businessId: number }

interface BrandRow {
  id:          number
  name:        string
  image_url:   string | null
  search_term: string
  order:       number
  visible:     boolean
}

/** Lo que se edita en el modal. id null = marca nueva. */
interface Borrador { id: number | null; name: string; search_term: string; image_url: string | null }

const VACIO: Borrador = { id: null, name: '', search_term: '', image_url: null }

/** Búsqueda híbrida del proyecto: cada palabra en nombre o término, sin acentos ni mayúsculas. */
const coincide = (b: BrandRow, q: string): boolean =>
  matchesSearch({ ticket_number: b.name, cliente_nombre: b.search_term, cliente_telefono: null }, q)

/**
 * Marcas de "Comprá por marca". Grilla de cards compactas (4 col. en escritorio, 2 en móvil), buscador, edición en
 * Modal. Ojo, flechas y eliminar se guardan al instante; el orden de la grilla es el orden real del catálogo.
 */
export function TabBrands({ businessId: _b }: Props) {
  const { toast } = useToast()
  const [brands, setBrands]     = useState<BrandRow[]>([])
  const [loading, setLoading]   = useState(true)
  const [busyId, setBusyId]     = useState<number | null>(null)
  const [q, setQ]               = useState('')
  const [borrador, setBorrador] = useState<Borrador | null>(null)
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    // Ignora la respuesta de una carga vieja (montaje doble, o recarga tras un error) si ya hubo otra después.
    const ctrl = new AbortController()
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [])

  async function load(signal?: AbortSignal): Promise<void> {
    setLoading(true)
    try {
      const res = await fetch('/api/brands', { signal })
      if (signal?.aborted) return
      if (res.ok) {
        const data = await res.json() as { brands: BrandRow[] }
        setBrands(data.brands.slice().sort((a, b) => a.order - b.order))
      }
    } catch {
      if (signal?.aborted) return
      toast('Error de conexión al cargar las marcas.', 'error')
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  async function patchBrand(id: number, body: Partial<Omit<BrandRow, 'id'>>): Promise<boolean> {
    const res = await fetch(`/api/brands/${id}`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    })
    if (!res.ok) { toast('Error al guardar.', 'error'); return false }
    return true
  }

  async function deleteBrand(b: BrandRow): Promise<void> {
    if (!(await confirmAction({ title: 'Eliminar marca', message: `¿Eliminar la marca "${b.name}"? Sus productos no se borran.`, confirmLabel: 'Eliminar marca' }))) return
    setBusyId(b.id)
    try {
      const res = await fetch(`/api/brands/${b.id}`, { method: 'DELETE' })
      if (!res.ok) { toast('Error al eliminar.', 'error'); return }
      setBrands(prev => prev.filter(x => x.id !== b.id))
      toast('Marca eliminada.', 'success')
    } finally {
      setBusyId(null)
    }
  }

  /** Intercambia con la vecina y re-numera 0..n: solo se guardan las que cambiaron de posición. */
  async function move(id: number, dir: -1 | 1): Promise<void> {
    const idx = brands.findIndex(b => b.id === id)
    const swapIdx = idx + dir
    if (idx < 0 || swapIdx < 0 || swapIdx >= brands.length) return
    const prev = brands
    const next = brands.slice()
    ;[next[idx], next[swapIdx]] = [next[swapIdx], next[idx]]
    const renumerada = next.map((b, i) => ({ ...b, order: i }))
    const cambiadas = renumerada.filter(b => prev.find(p => p.id === b.id)?.order !== b.order)
    setBrands(renumerada)
    setBusyId(id)
    try {
      const oks = await Promise.all(cambiadas.map(b => patchBrand(b.id, { order: b.order })))
      if (oks.every(Boolean)) toast('Orden guardado.', 'success')
      else void load()
    } finally {
      setBusyId(null)
    }
  }

  async function toggleVisible(b: BrandRow): Promise<void> {
    const nextVisible = !b.visible
    setBrands(prev => prev.map(x => x.id === b.id ? { ...x, visible: nextVisible } : x))
    setBusyId(b.id)
    try {
      const ok = await patchBrand(b.id, { visible: nextVisible })
      if (ok) toast(nextVisible ? 'Marca visible en el catálogo.' : 'Marca oculta del catálogo.', 'success')
      else setBrands(prev => prev.map(x => x.id === b.id ? { ...x, visible: b.visible } : x))
    } finally {
      setBusyId(null)
    }
  }

  async function guardarBorrador(): Promise<void> {
    if (!borrador) return
    const name = borrador.name.trim()
    // El término es opcional para el dueño: si lo deja vacío, se busca por el nombre.
    const search_term = borrador.search_term.trim() || name
    if (!name) { toast('Escribe el nombre de la marca.', 'error'); return }

    setGuardando(true)
    try {
      if (borrador.id === null) {
        const res = await fetch('/api/brands', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ name, search_term, ...(borrador.image_url ? { image_url: borrador.image_url } : {}) }),
        })
        if (!res.ok) {
          const data = await res.json().catch(() => null) as { error?: string } | null
          toast(data?.error ?? 'Revisa los datos de la marca.', 'error')
          return
        }
        const data = await res.json() as { brand: BrandRow }
        setBrands(prev => [...prev, data.brand])
        toast('Marca creada.', 'success')
      } else {
        const id = borrador.id
        const ok = await patchBrand(id, { name, search_term, image_url: borrador.image_url })
        if (!ok) return
        setBrands(prev => prev.map(x => x.id === id ? { ...x, name, search_term, image_url: borrador.image_url } : x))
        toast('Marca guardada.', 'success')
      }
      setBorrador(null)
    } finally {
      setGuardando(false)
    }
  }

  const buscando = q.trim().length > 0
  const lista = buscando ? brands.filter(b => coincide(b, q)) : brands
  const abrirNueva = (): void => setBorrador(VACIO)

  return (
    <div className={styles.configSection}>
      <div className={m.cabecera}>
        <div>
          <h2 className={styles.pageTitle}>Marcas</h2>
          <p className={styles.pageSubtitle}>
            Las marcas de “Comprá por marca” en tu catálogo. Aparecen en el mismo orden que ves aquí.
          </p>
        </div>
        <Button variant="primary" leftIcon={<Plus size={16} aria-hidden="true" />} onClick={abrirNueva} className={m.agregarEscritorio} data-testid="marca-agregar">
          Agregar marca
        </Button>
      </div>

      <BarraBusqueda
        valor={q}
        onChange={setQ}
        placeholder="Buscar marca…"
        ariaLabel="Buscar marca"
        accion={{ texto: 'Agregar marca', icono: <Plus size={16} aria-hidden="true" />, onClick: abrirNueva, soloMovil: true }}
      />

      {loading ? (
        <p className={styles.pageSubtitle}>Cargando…</p>
      ) : lista.length === 0 ? (
        <EmptyState
          icon={Tag}
          title={buscando ? 'Ninguna marca coincide' : 'Aún no tienes marcas'}
          description={buscando ? 'Prueba con otra palabra.' : 'Agrega la primera para mostrarla en tu catálogo.'}
        />
      ) : (
        <>
          {buscando && <p className={m.aviso}>Para cambiar el orden, borra la búsqueda.</p>}
          <ul className={m.grilla} aria-label="Marcas" data-testid="marcas-grilla">
            {lista.map(b => {
              const pos = brands.findIndex(x => x.id === b.id)
              const busy = busyId === b.id
              return (
                <li key={b.id} className={`${m.card} ${b.visible ? '' : m.oculta}`} data-testid="marca-card" data-marca={b.name}>
                  <div className={m.cuerpo}>
                    <span className={m.logo} aria-hidden="true">
                      {b.image_url
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={b.image_url} alt="" className={m.logoImg} />
                        : b.name.charAt(0).toUpperCase()}
                    </span>
                    <span className={m.textos}>
                      <span className={m.nombre}>{b.name}</span>
                      <span className={m.termino} title="Término de búsqueda">{b.search_term}</span>
                      {!b.visible && <span className={m.estado}>Oculta</span>}
                    </span>
                  </div>
                  <div className={m.acciones}>
                    <Button variant="ghost" size="sm" className={`${m.icono} ${m.flecha}`} onClick={() => void move(b.id, -1)} disabled={buscando || pos === 0 || busy} aria-label={`Mover ${b.name} antes`}>
                      <ChevronLeft size={16} aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="sm" className={`${m.icono} ${m.flecha}`} onClick={() => void move(b.id, 1)} disabled={buscando || pos === brands.length - 1 || busy} aria-label={`Mover ${b.name} después`}>
                      <ChevronRight size={16} aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="sm" className={m.icono} onClick={() => void toggleVisible(b)} disabled={busy} aria-label={b.visible ? `Ocultar ${b.name}` : `Mostrar ${b.name}`} aria-pressed={!b.visible}>
                      {b.visible ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
                    </Button>
                    <Menu.Root>
                      <Menu.Trigger asChild>
                        <Button variant="ghost" size="sm" className={m.icono} disabled={busy} aria-label={`Más acciones de ${b.name}`}>
                          <MoreHorizontal size={16} aria-hidden="true" />
                        </Button>
                      </Menu.Trigger>
                      <Menu.Portal>
                        <Menu.Content className={m.menu} align="end" sideOffset={4}>
                          <Menu.Item className={m.menuItem} onSelect={() => setBorrador({ id: b.id, name: b.name, search_term: b.search_term, image_url: b.image_url })}>
                            <Pencil size={15} aria-hidden="true" /> Editar
                          </Menu.Item>
                          {/* En móvil las flechas viven aquí: 4 botones de 44 px no caben en una card de media pantalla. */}
                          <Menu.Item className={`${m.menuItem} ${m.soloMovil}`} disabled={buscando || pos === 0} onSelect={() => void move(b.id, -1)}>
                            <ChevronLeft size={15} aria-hidden="true" /> Mover antes
                          </Menu.Item>
                          <Menu.Item className={`${m.menuItem} ${m.soloMovil}`} disabled={buscando || pos === brands.length - 1} onSelect={() => void move(b.id, 1)}>
                            <ChevronRight size={15} aria-hidden="true" /> Mover después
                          </Menu.Item>
                          <Menu.Item className={`${m.menuItem} ${m.menuPeligro}`} onSelect={() => void deleteBrand(b)}>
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
        title={borrador?.id === null ? 'Agregar marca' : 'Editar marca'}
        size="sm"
        footer={(
          <>
            <Button variant="secondary" onClick={() => setBorrador(null)} disabled={guardando}>Cancelar</Button>
            <Button variant="primary" onClick={() => void guardarBorrador()} loading={guardando} data-testid="marca-guardar">Guardar</Button>
          </>
        )}
      >
        {borrador && (
          <div className={m.form}>
            <Input
              label="Nombre"
              value={borrador.name}
              onChange={e => setBorrador({ ...borrador, name: e.target.value })}
              maxLength={60}
              data-testid="marca-nombre"
            />
            <Input
              label="Buscar sus productos por"
              hint="La palabra con la que se buscan sus productos al tocar la marca. Si la dejas vacía, se usa el nombre."
              value={borrador.search_term}
              onChange={e => setBorrador({ ...borrador, search_term: e.target.value })}
              placeholder={borrador.name || 'Igual al nombre'}
              maxLength={60}
              data-testid="marca-termino"
            />
            <ImageField
              label="Logo (opcional — sin logo se muestra la inicial)"
              labelClassName={styles.label}
              value={borrador.image_url}
              onChange={v => setBorrador(prev => prev ? { ...prev, image_url: v } : prev)}
              uploadType="brand"
              resultField="thumb"
              removable
              layout="inline"
              boxClassName={styles.logoPreview}
              emptyContent={borrador.name.charAt(0).toUpperCase() || '?'}
            />
          </div>
        )}
      </Modal>
    </div>
  )
}
