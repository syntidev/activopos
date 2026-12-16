'use client'

import { confirmAction } from '@/context/ConfirmContext'
import { useEffect, useState } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Plus, Trash2, Layers, Pencil, Star, MoreHorizontal } from 'lucide-react'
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

interface CollectionRow {
  id:          number
  slug:        string
  name:        string
  year:        number | null
  cover_path:  string | null
  active:      boolean
  is_cartelera_activa: boolean
  _count?:     { products: number }
}

/** Productos que necesita la cartelera (grid premium 1+4); con menos, el catálogo no la muestra. */
const CARTELERA_MIN_PRODUCTS = 5

const EMPTY_DRAFT = { slug: '', name: '', year: '', cover_path: '' }

function slugify(s: string): string {
  return s.trim().toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // sin acentos
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/** Búsqueda híbrida: cada palabra en nombre, enlace o año. */
const coincide = (c: CollectionRow, q: string): boolean =>
  matchesSearch({ ticket_number: c.name, cliente_nombre: `${c.slug} ${c.year ?? ''}`, cliente_telefono: null }, q)

/**
 * Colecciones: grilla de cards compactas con buscador; crear y editar en Modal. La cartelera (estrella) se guarda al
 * instante. Sin ojo ni flechas: en el modelo `active=false` ES el borrado (soft delete) y no hay columna de orden; el
 * servidor las lista de la más nueva a la más vieja. Ocultar y reordenar quedan pendientes de CLI-A.
 */
export function TabColecciones({ businessId: _b }: Props) {
  const { toast } = useToast()
  const [collections, setCollections] = useState<CollectionRow[]>([])
  const [loading, setLoading]         = useState(true)
  const [busy, setBusy]               = useState(false)
  const [showForm, setShowForm]       = useState(false)
  const [editingId, setEditingId]     = useState<number | null>(null)
  const [draft, setDraft]             = useState(EMPTY_DRAFT)
  const [slugTouched, setSlugTouched] = useState(false)
  const [q, setQ]                     = useState('')

  useEffect(() => {
    const ctrl = new AbortController()
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [])

  async function load(signal?: AbortSignal): Promise<void> {
    setLoading(true)
    try {
      const res = await fetch('/api/collections', { signal })
      if (signal?.aborted) return
      if (res.ok) {
        const data = await res.json() as { collections: CollectionRow[] }
        setCollections(data.collections)
      }
    } catch {
      if (signal?.aborted) return
      toast('Error de conexión al cargar colecciones.', 'error')
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  function openCreate(): void {
    setEditingId(null)
    setDraft(EMPTY_DRAFT)
    setSlugTouched(false)
    setShowForm(true)
  }

  function openEdit(c: CollectionRow): void {
    setEditingId(c.id)
    setDraft({ slug: c.slug, name: c.name, year: c.year != null ? String(c.year) : '', cover_path: c.cover_path ?? '' })
    setSlugTouched(true)
    setShowForm(true)
  }

  function setName(name: string): void {
    setDraft(d => ({ ...d, name, slug: slugTouched ? d.slug : slugify(name) }))
  }

  async function save(): Promise<void> {
    if (!draft.name.trim()) { toast('El nombre es requerido.', 'error'); return }
    if (!editingId && !draft.slug.trim()) { toast('El enlace es requerido.', 'error'); return }

    setBusy(true)
    try {
      const yearNum = draft.year.trim() ? parseInt(draft.year, 10) : null
      if (editingId) {
        const res = await fetch(`/api/collections/${draft.slug}`, {
          method:  'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ name: draft.name.trim(), year: yearNum, cover_path: draft.cover_path || null }),
        })
        if (!res.ok) {
          const data = await res.json().catch(() => null) as { error?: string } | null
          toast(data?.error ?? 'Error al guardar.', 'error')
          return
        }
        toast('Colección actualizada.', 'success')
      } else {
        const res = await fetch('/api/collections', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ slug: draft.slug.trim(), name: draft.name.trim(), year: yearNum, cover_path: draft.cover_path || null }),
        })
        if (!res.ok) {
          const data = await res.json().catch(() => null) as { error?: string } | null
          toast(data?.error ?? 'Error al crear la colección.', 'error')
          return
        }
        toast('Colección creada.', 'success')
      }
      setShowForm(false)
      await load()
    } finally {
      setBusy(false)
    }
  }

  /** PATCH al instante de un solo campo; recarga la lista (la cartelera apaga la anterior en el servidor). */
  async function patch(c: CollectionRow, body: { is_cartelera_activa: boolean }, ok: string, fallo: string): Promise<void> {
    setBusy(true)
    try {
      const res = await fetch(`/api/collections/${c.slug}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(body),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null) as { error?: string } | null
        toast(data?.error ?? fallo, 'error')
        return
      }
      toast(ok, 'success')
      await load()
    } catch {
      toast('Error de conexión.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const toggleCartelera = (c: CollectionRow): Promise<void> => patch(
    c, { is_cartelera_activa: !c.is_cartelera_activa },
    c.is_cartelera_activa ? 'Cartelera desactivada.' : `"${c.name}" es ahora la cartelera del momento.`,
    'No se pudo cambiar la cartelera.',
  )

  async function remove(c: CollectionRow): Promise<void> {
    if (!(await confirmAction({ title: 'Eliminar colección', message: `¿Eliminar la colección "${c.name}"? Los productos no se borran, solo dejan de estar agrupados acá.`, confirmLabel: 'Eliminar colección' }))) return
    setBusy(true)
    try {
      const res = await fetch(`/api/collections/${c.slug}`, { method: 'DELETE' })
      if (!res.ok) { toast('Error al eliminar.', 'error'); return }
      setCollections(prev => prev.filter(x => x.id !== c.id))
      toast('Colección eliminada.', 'success')
    } finally {
      setBusy(false)
    }
  }

  const buscando = q.trim().length > 0
  const lista = buscando ? collections.filter(c => coincide(c, q)) : collections

  return (
    <div className={styles.configSection}>
      <div className={m.cabecera}>
        <div>
          <h2 className={styles.pageTitle}>Colecciones</h2>
          <p className={styles.pageSubtitle}>
            Agrupa productos por temporada o edición (ej. “200k 2027”) para mostrarlos juntos en tu catálogo.
            La estrella marca la cartelera del momento: solo una a la vez.
          </p>
        </div>
        <Button variant="primary" leftIcon={<Plus size={16} aria-hidden="true" />} onClick={openCreate} className={m.agregarEscritorio}>
          Nueva colección
        </Button>
      </div>

      <BarraBusqueda
        valor={q}
        onChange={setQ}
        placeholder="Buscar colección…"
        ariaLabel="Buscar colección"
        accion={{ texto: 'Nueva colección', icono: <Plus size={16} aria-hidden="true" />, onClick: openCreate, soloMovil: true }}
      />

      {loading ? (
        <p className={styles.pageSubtitle}>Cargando…</p>
      ) : lista.length === 0 ? (
        <EmptyState
          icon={Layers}
          title={buscando ? 'Ninguna colección coincide' : 'Aún no tienes colecciones'}
          description={buscando ? 'Prueba con otra palabra.' : 'Crea la primera para agrupar productos en tu catálogo.'}
        />
      ) : (
        <ul className={m.grilla} aria-label="Colecciones" data-testid="colecciones-grilla">
          {lista.map(c => {
            const productos = c._count?.products ?? 0
            return (
              <li key={c.id} className={m.card} data-testid="coleccion-card">
                <div className={m.cuerpo}>
                  <span className={m.logo} aria-hidden="true">
                    {c.cover_path
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={c.cover_path} alt="" className={m.portadaImg} />
                      : <Layers size={18} />}
                  </span>
                  <span className={m.textos}>
                    <span className={m.nombre}>{c.name}</span>
                    <span className={m.termino}>
                      {c.year ? `${c.year} · ` : ''}{productos} producto{productos === 1 ? '' : 's'}
                    </span>
                    {c.is_cartelera_activa && (
                      <span className={m.destacada}>
                        {productos < CARTELERA_MIN_PRODUCTS ? `Cartelera · necesita ${CARTELERA_MIN_PRODUCTS} productos` : 'Cartelera del momento'}
                      </span>
                    )}
                  </span>
                </div>
                <div className={m.acciones}>
                  <Button
                    variant="ghost" size="sm" className={m.icono}
                    onClick={() => void toggleCartelera(c)} disabled={busy}
                    aria-pressed={c.is_cartelera_activa}
                    aria-label={`${c.is_cartelera_activa ? 'Desactivar' : 'Activar'} "${c.name}" como cartelera del momento`}
                  >
                    <Star size={16} aria-hidden="true" className={c.is_cartelera_activa ? m.estrellaOn : ''} />
                  </Button>
                  <Menu.Root>
                    <Menu.Trigger asChild>
                      <Button variant="ghost" size="sm" className={m.icono} disabled={busy} aria-label={`Más acciones de ${c.name}`}>
                        <MoreHorizontal size={16} aria-hidden="true" />
                      </Button>
                    </Menu.Trigger>
                    <Menu.Portal>
                      <Menu.Content className={m.menu} align="end" sideOffset={4}>
                        <Menu.Item className={m.menuItem} onSelect={() => openEdit(c)}>
                          <Pencil size={15} aria-hidden="true" /> Editar
                        </Menu.Item>
                        <Menu.Item className={`${m.menuItem} ${m.menuPeligro}`} onSelect={() => void remove(c)}>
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
      )}

      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title={editingId ? 'Editar colección' : 'Nueva colección'}
        size="sm"
        footer={(
          <>
            <Button variant="secondary" onClick={() => setShowForm(false)} disabled={busy}>Cancelar</Button>
            <Button variant="primary" onClick={() => void save()} loading={busy}>Guardar</Button>
          </>
        )}
      >
        <div className={m.form}>
          <Input label="Nombre" value={draft.name} onChange={e => setName(e.target.value)} maxLength={120} />
          <Input
            label="Enlace"
            hint={editingId ? 'El enlace no se cambia: ya puede estar compartido.' : 'Se arma solo con el nombre. Es la dirección de la colección en tu catálogo.'}
            value={draft.slug}
            onChange={e => { setSlugTouched(true); setDraft(d => ({ ...d, slug: slugify(e.target.value) })) }}
            disabled={!!editingId}
            placeholder="200k-2027"
            maxLength={60}
          />
          <Input
            label="Edición / año (opcional)"
            type="number"
            value={draft.year}
            onChange={e => setDraft(d => ({ ...d, year: e.target.value }))}
            placeholder="2027"
          />
          <ImageField label="Imagen de portada" value={draft.cover_path || null} onChange={v => setDraft(d => ({ ...d, cover_path: v ?? '' }))} uploadType="landing" compress removable boxClassName={styles.imageFieldDropZone} imgClassName={styles.imageFieldPreview} labelClassName={styles.label} />
        </div>
      </Modal>
    </div>
  )
}
