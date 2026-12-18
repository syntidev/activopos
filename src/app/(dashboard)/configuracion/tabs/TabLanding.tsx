'use client'


import { confirmAction } from '@/context/ConfirmContext'
import { useEffect, useId, useRef, useState } from 'react'
import {
  Plus, Trash2, ChevronUp, ChevronDown, Eye, EyeOff, LayoutTemplate,
  Image as ImageIcon, GalleryHorizontal, Users, BookOpen, LayoutGrid, Megaphone, ShoppingBag, Tags,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useToast } from '@/components/ui/Toast'
import { ImageField } from '@/components/ui/ImageField'
import { SlideMediaEditor } from '@/components/ui/SlideMediaEditor'
import { clampFocus, readShowOn } from '@/lib/slide-media'
import { SECTION_TYPES, PRODUCT_LIST_SLOTS } from '@/lib/landing-sections'
import type {
  SectionType, HeroConfig, EventSliderConfig, CommunityConfig, StoryConfig, CollectionGridConfig,
  AnnouncementPopupConfig, SlideConfig, CommunityItemConfig, ProductListConfig, CategoryListConfig,
  ProductListSlot, HeroTileConfig,
} from '@/lib/landing-sections'

const SLOT_LABELS: Record<ProductListSlot, string> = {
  novedades:  'Novedades',
  columna_1:  'Columna final 1',
  columna_2:  'Columna final 2',
  columna_3:  'Columna final 3',
  columna_4:  'Columna final 4',
}
import styles from '../configuracion.module.css'
import { DestinoField, useDestinos } from './DestinoField'
import { DeportesFotosCard } from './DeportesFotosCard'

interface Props { businessId: number }

interface SectionRow {
  id:      number
  type:    SectionType
  order:   number
  visible: boolean
  config:  Record<string, unknown>
  isNew?:  boolean
}

const TYPE_LABELS: Record<SectionType, string> = {
  hero:                'Hero',
  event_slider:        'Banner de evento',
  community:           'Comunidad',
  story:               'Historia de marca',
  collection_grid:     'Colección',
  announcement_popup:  'Popup de anuncio',
  product_list:         'Lista de productos',
  category_list:        'Lista de categorías',
}

const TYPE_ICONS: Record<SectionType, LucideIcon> = {
  hero:               ImageIcon,
  event_slider:       GalleryHorizontal,
  community:          Users,
  story:              BookOpen,
  collection_grid:    LayoutGrid,
  announcement_popup: Megaphone,
  product_list:        ShoppingBag,
  category_list:       Tags,
}

// Tipos que admiten varias secciones a la vez; el resto sigue siendo uno por landing.
const REPEATABLE_TYPES: SectionType[] = ['product_list', 'category_list']

// Un 400 trae el detalle real de Zod (issues[0].message, ej. "cta_link: Link
// inválido..."); solo cae al fallback genérico si el body no es el JSON
// esperado. Compartido entre PATCH (sección existente) y POST (sección nueva)
// -- antes cada uno tenía su propia copia y divergieron (ver patchSection).
interface ZodIssueLite { message: string; path?: (string | number)[]; code?: string; maximum?: number | bigint }

const CAMPO_LABEL: Record<string, string> = {
  title: 'Título', subtitle: 'Subtítulo', cta_text: 'Texto del botón', cta_link: 'Link del botón',
  image_url: 'Imagen', mobile_path: 'Imagen móvil', video_url: 'Video', heading: 'Encabezado', subheading: 'Subtítulo',
  eyebrow: 'Etiqueta pequeña', body: 'Texto', product_tag: 'Etiqueta del producto', slides: 'Slides', items: 'Fotos',
  collection_id: 'Colección', category_ids: 'Categorías', product_ids: 'Productos', titulo: 'Título', subtitulo: 'Subtítulo',
}

// Zod habla inglés ("String must contain at least 1 character(s)"): se traduce y se nombra el campo que falla.
function issueEnEspanol(i: ZodIssueLite): string {
  const campo = CAMPO_LABEL[String(i.path?.[i.path.length - 1] ?? '')]
  if (!campo) return i.message
  switch (i.code) {
    case 'too_small':
    case 'invalid_type':  return `${campo} es obligatorio.`
    case 'too_big':       return `${campo}: máximo ${i.maximum} caracteres.`
    case 'invalid_union': return `${campo} no es válido: usa una ruta interna (/...) o una URL http(s).`
    case 'custom':        return i.path?.includes('image_url') ? `${campo} debe ser una imagen subida desde el panel.` : i.message
    default:              return `${campo} no es válido.`
  }
}

function extractErrorMessage(data: { error?: string; issues?: ZodIssueLite[] } | null, fallback: string): string {
  const issue = data?.issues?.[0]
  return issue ? issueEnEspanol(issue) : data?.error ?? fallback
}

const EMPTY_SLIDE: SlideConfig = { title: '', subtitle: '', cta_text: '', cta_link: '', image_url: '' }
const EMPTY_ITEM: CommunityItemConfig = { image_url: '', product_tag: '' }

const DEFAULT_CONFIG: Record<SectionType, Record<string, unknown>> = {
  hero:            { title: '', subtitle: '', cta_text: '', cta_link: '', image_url: '' } satisfies HeroConfig,
  event_slider:    { slides: [EMPTY_SLIDE, { ...EMPTY_SLIDE }] } satisfies EventSliderConfig,
  community:       { heading: '', subheading: '', items: [EMPTY_ITEM, { ...EMPTY_ITEM }] } satisfies CommunityConfig,
  story:           { eyebrow: '', title: '', body: '', image_url: '' } satisfies StoryConfig,
  // collection_id=0 no pasa el schema (.positive()) hasta que el admin elija una
  // colección real -- mismo patrón que hero/story arrancando con strings vacíos
  // que tampoco pasan min(1): "Se persiste recién cuando el admin llena el form".
  collection_grid: { collection_id: 0 } satisfies CollectionGridConfig,
  announcement_popup: { image_url: '', heading: '', delay_ms: 2500 } satisfies AnnouncementPopupConfig,
  product_list:     { modo: 'manual', product_ids: [] } satisfies ProductListConfig,
  category_list:    { category_ids: [] } satisfies CategoryListConfig,
}

export function TabLanding({ businessId: _b }: Props) {
  const { toast } = useToast()
  const [sections, setSections] = useState<SectionRow[]>([])
  const [loading, setLoading]   = useState(true)
  const [busyId, setBusyId]     = useState<number | null>(null)
  const [picking, setPicking]   = useState(false)

  useEffect(() => { load() }, [])

  async function load() {
    setLoading(true)
    try {
      const res = await fetch('/api/landing-sections')
      if (res.ok) {
        const data = await res.json() as { sections: SectionRow[] }
        setSections(data.sections.slice().sort((a, b) => a.order - b.order))
      }
    } catch {
      toast('Error de conexión al cargar las secciones.', 'error')
    } finally {
      setLoading(false)
    }
  }

  const existingTypes = new Set(sections.map(s => s.type))
  const addableTypes  = SECTION_TYPES.filter(t => REPEATABLE_TYPES.includes(t) || !existingTypes.has(t))

  // Borrador local, sin POST todavía — los campos requeridos (título, imagen…)
  // empiezan vacíos y el schema Zod exige min(1) + image_url con formato
  // válido, así que un POST inmediato con defaults vacíos siempre da 400.
  // Se persiste recién cuando el admin llena el form y presiona Guardar.
  function addSection(type: SectionType) {
    const draft: SectionRow = {
      id:      -Date.now(),
      type,
      order:   sections.length,
      visible: true,
      config:  DEFAULT_CONFIG[type],
      isNew:   true,
    }
    setSections(prev => [...prev, draft])
    setPicking(false)
  }

  async function patchSection(id: number, body: Partial<{ config: unknown; visible: boolean; order: number }>): Promise<boolean> {
    const res = await fetch(`/api/landing-sections/${id}`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    })
    if (!res.ok) {
      // Bug real 2026-10-05: esto mostraba "Error al guardar." genérico sin
      // decir QUÉ campo falló. Una sección existente (el 99% de los guardados
      // reales -- editar algo que ya existe) pasa SIEMPRE por acá, nunca por
      // el POST de abajo, así que el 400 con el detalle de Zod se perdía y el
      // dueño no tenía forma de saber qué corregir. Mismo extractErrorMessage
      // que usa saveConfig() para una sección nueva.
      const data = await res.json().catch(() => null) as { error?: string; issues?: { message: string }[] } | null
      toast(extractErrorMessage(data, 'Error al guardar.'), 'error')
      return false
    }
    return true
  }

  async function deleteSection(id: number, isNew?: boolean) {
    if (!(await confirmAction({ title: 'Eliminar sección', message: '¿Eliminar esta sección del catálogo?', confirmLabel: 'Eliminar sección' }))) return
    if (isNew) { setSections(prev => prev.filter(s => s.id !== id)); return }
    setBusyId(id)
    try {
      const res = await fetch(`/api/landing-sections/${id}`, { method: 'DELETE' })
      if (!res.ok) { toast('Error al eliminar.', 'error'); return }
      setSections(prev => prev.filter(s => s.id !== id))
      toast('Sección eliminada.', 'success')
    } finally {
      setBusyId(null)
    }
  }

  async function move(id: number, dir: -1 | 1) {
    const idx = sections.findIndex(s => s.id === id)
    const swapIdx = idx + dir
    if (swapIdx < 0 || swapIdx >= sections.length) return
    const a = sections[idx]
    const b = sections[swapIdx]
    const next = sections.slice()
    next[idx]     = { ...b, order: a.order }
    next[swapIdx] = { ...a, order: b.order }
    next.sort((x, y) => x.order - y.order)
    setSections(next)
    // Borradores (isNew, sin fila real todavía) reordenan solo local — nada que PATCH.
    setBusyId(id)
    try {
      await Promise.all([
        a.isNew ? Promise.resolve(true) : patchSection(a.id, { order: b.order }),
        b.isNew ? Promise.resolve(true) : patchSection(b.id, { order: a.order }),
      ])
    } finally {
      setBusyId(null)
    }
  }

  async function toggleVisible(s: SectionRow) {
    const nextVisible = !s.visible
    setSections(prev => prev.map(x => x.id === s.id ? { ...x, visible: nextVisible } : x))
    if (s.isNew) return
    setBusyId(s.id)
    try {
      const ok = await patchSection(s.id, { visible: nextVisible })
      if (!ok) setSections(prev => prev.map(x => x.id === s.id ? { ...x, visible: s.visible } : x))
    } finally {
      setBusyId(null)
    }
  }

  function updateConfig(id: number, config: Record<string, unknown>) {
    setSections(prev => prev.map(s => s.id === id ? { ...s, config } : s))
  }

  async function saveConfig(s: SectionRow) {
    setBusyId(s.id)
    try {
      if (s.isNew) {
        const res = await fetch('/api/landing-sections', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ type: s.type, config: s.config, visible: s.visible }),
        })
        if (!res.ok) {
          const data = await res.json().catch(() => null) as { error?: string; issues?: { message: string }[] } | null
          toast(extractErrorMessage(data, 'Revisa los campos requeridos.'), 'error')
          return
        }
        const data = await res.json() as { section: SectionRow }
        setSections(prev => prev.map(x => x.id === s.id ? { ...data.section, isNew: false } : x))
        toast('Sección creada.', 'success')
        return
      }
      const ok = await patchSection(s.id, { config: s.config })
      if (ok) toast('Sección guardada.', 'success')
    } finally {
      setBusyId(null)
    }
  }

  if (loading) {
    return (
      <div className={styles.configSection}>
        <div className={styles.pageHeader}>
          <h2 className={styles.pageTitle}>Landing del Catálogo</h2>
        </div>
        <p className={styles.pageSubtitle}>Cargando…</p>
      </div>
    )
  }

  return (
    <div className={styles.configSection}>
      <div className={styles.pageHeader}>
        <h2 className={styles.pageTitle}>Landing del Catálogo</h2>
        <p className={styles.pageSubtitle}>
          Secciones editoriales del catálogo público — hero, banner de evento, comunidad e historia de marca.
          El orden acá define el orden real en el catálogo.
        </p>
      </div>

      {sections.map((s, i) => (
        <SectionCard
          key={s.id}
          section={s}
          isFirst={i === 0}
          isLast={i === sections.length - 1}
          busy={busyId === s.id}
          // Un slot, un dueño -- excluye el propio para no auto-bloquearse al reeditar.
          usedSlots={new Set(
            sections
              .filter(o => o.id !== s.id && o.type === 'product_list')
              .map(o => (o.config as ProductListConfig).slot)
              .filter((slot): slot is ProductListSlot => Boolean(slot)),
          )}
          onMoveUp={() => move(s.id, -1)}
          onMoveDown={() => move(s.id, 1)}
          onToggleVisible={() => toggleVisible(s)}
          onDelete={() => deleteSection(s.id, s.isNew)}
          onConfigChange={(cfg) => updateConfig(s.id, cfg)}
          onSave={() => saveConfig(s)}
        />
      ))}

      {!picking ? (
        <Button variant="secondary" onClick={() => setPicking(true)}>
          <Plus size={14} aria-hidden="true" /> Agregar sección
        </Button>
      ) : (
        <div className={styles.formCard}>
          <div className={styles.landingCardHeader}>
            <h3 className={styles.formCardTitle}>
              <Plus size={16} aria-hidden="true" />
              ¿Qué sección quieres agregar?
            </h3>
            <Button variant="ghost" onClick={() => setPicking(false)}>Cancelar</Button>
          </div>
          <div className={styles.segmentGrid}>
            {addableTypes.map(t => {
              const Icon = TYPE_ICONS[t]
              return (
                <button key={t} type="button" className={styles.segmentCard} onClick={() => addSection(t)}>
                  <Icon size={22} aria-hidden="true" />
                  <span className={styles.segmentCardLabel}>{TYPE_LABELS[t]}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      <DeportesFotosCard />
    </div>
  )
}

/* ── Tarjeta por sección — header con controles + form del tipo ────────── */

interface SectionCardProps {
  section:         SectionRow
  isFirst:         boolean
  isLast:          boolean
  busy:            boolean
  usedSlots:       Set<ProductListSlot>
  onMoveUp:        () => void
  onMoveDown:      () => void
  onToggleVisible: () => void
  onDelete:        () => void
  onConfigChange:  (config: Record<string, unknown>) => void
  onSave:          () => void
}

function SectionCard({
  section, isFirst, isLast, busy, usedSlots,
  onMoveUp, onMoveDown, onToggleVisible, onDelete, onConfigChange, onSave,
}: SectionCardProps) {
  return (
    <div className={styles.formCard}>
      <div className={styles.landingCardHeader}>
        <h3 className={styles.formCardTitle}>
          <LayoutTemplate size={16} aria-hidden="true" />
          {/* product_list/category_list no tienen label propio todavía (sin
              form de admin, ver nota en TYPE_LABELS) -- muestra el tipo crudo
              en vez de undefined si una sección de ese tipo llega a existir. */}
          {(TYPE_LABELS as Partial<Record<SectionType, string>>)[section.type] ?? section.type}
          {!section.visible && <span className={styles.landingHiddenBadge}>Oculta</span>}
        </h3>
        <div className={styles.landingCardControls}>
          <button type="button" className={styles.landingIconBtn} onClick={onMoveUp} disabled={isFirst || busy} aria-label="Subir sección">
            <ChevronUp size={15} aria-hidden="true" />
          </button>
          <button type="button" className={styles.landingIconBtn} onClick={onMoveDown} disabled={isLast || busy} aria-label="Bajar sección">
            <ChevronDown size={15} aria-hidden="true" />
          </button>
          <button type="button" className={styles.landingIconBtn} onClick={onToggleVisible} disabled={busy} aria-label={section.visible ? 'Ocultar sección' : 'Mostrar sección'}>
            {section.visible ? <Eye size={15} aria-hidden="true" /> : <EyeOff size={15} aria-hidden="true" />}
          </button>
          <button type="button" className={`${styles.landingIconBtn} ${styles.landingIconBtnDanger}`} onClick={onDelete} disabled={busy} aria-label="Eliminar sección">
            <Trash2 size={15} aria-hidden="true" />
          </button>
        </div>
      </div>

      {section.type === 'hero'               && <HeroForm               config={section.config as unknown as HeroConfig} onChange={onConfigChange} />}
      {section.type === 'event_slider'       && <EventSliderForm        config={section.config as unknown as EventSliderConfig} onChange={onConfigChange} />}
      {section.type === 'community'          && <CommunityForm          config={section.config as unknown as CommunityConfig} onChange={onConfigChange} />}
      {section.type === 'story'              && <StoryForm              config={section.config as unknown as StoryConfig} onChange={onConfigChange} />}
      {section.type === 'collection_grid'    && <CollectionGridForm     config={section.config as unknown as CollectionGridConfig} onChange={onConfigChange} />}
      {section.type === 'announcement_popup' && <AnnouncementPopupForm  config={section.config as unknown as AnnouncementPopupConfig} onChange={onConfigChange} />}
      {section.type === 'product_list'        && <ProductListForm        config={section.config as unknown as ProductListConfig} usedSlots={usedSlots} onChange={onConfigChange} />}
      {section.type === 'category_list'       && <CategoryListForm       config={section.config as unknown as CategoryListConfig} onChange={onConfigChange} />}

      <div className={styles.saveRow}>
        {/* image_url vacío -> el schema (.strict(), sin .optional()) rechaza el
            POST/PATCH igual, pero deshabilitar acá evita el viaje a la API y
            el mensaje de error genérico: "el form no debe permitir guardar
            sin imagen" (nota de diseño explícita del sprint). */}
        <Button
          variant="primary"
          onClick={onSave}
          loading={busy}
          disabled={section.type === 'announcement_popup' && !(section.config as unknown as AnnouncementPopupConfig).image_url}
        >
          Guardar
        </Button>
      </div>
    </div>
  )
}


/* ── Formularios por tipo — solo campos, sin builder visual ────────────── */

const HERO_LAYOUTS = [
  { value: 'clasico', label: 'Clásico (una imagen a todo lo ancho)', thumb: 'heroThumbClasico', piezas: 1 },
  { value: 'grilla',  label: 'Grilla (una grande y dos pequeñas)',   thumb: 'heroThumbGrilla',  piezas: 3 },
] as const
const HERO_TILE_LABELS = ['Tarjeta de arriba a la derecha', 'Tarjeta de abajo a la derecha'] as const
const EMPTY_TILE: HeroTileConfig = { image_url: '', title: '', cta_text: '', cta_link: '' }

function HeroForm({ config, onChange }: { config: HeroConfig; onChange: (c: HeroConfig) => void }) {
  const set = <K extends keyof HeroConfig>(k: K) => (v: HeroConfig[K]) => onChange({ ...config, [k]: v })
  const grilla = config.layout === 'grilla'
  const tiles = HERO_TILE_LABELS.map((_, i) => config.tiles?.[i] ?? EMPTY_TILE)
  const setTile = (i: number, patch: Partial<HeroTileConfig>) =>
    set('tiles')(tiles.map((t, idx) => idx === i ? { ...t, ...patch } : t))
  const destinos = useDestinos(grilla)
  return (
    <div className={styles.formFields}>
      <div className={styles.fieldGroup} role="group" aria-label="Formato del hero">
        <span className={styles.label}>Formato</span>
        <div className={styles.heroLayoutOptions}>
          {HERO_LAYOUTS.map(o => {
            const activo = (config.layout ?? 'clasico') === o.value
            return (
              <button key={o.value} type="button" aria-pressed={activo}
                className={`${styles.segmentCard} ${activo ? styles.segmentCardActive : ''}`}
                onClick={() => set('layout')(o.value)}>
                <span className={`${styles.heroThumb} ${styles[o.thumb]}`} aria-hidden="true">
                  {Array.from({ length: o.piezas }, (_, i) => <span key={i} />)}
                </span>
                <span className={styles.segmentCardLabel}>{o.label}</span>
              </button>
            )
          })}
        </div>
      </div>
      {grilla && <span className={styles.landingSubCardTitle}>Tarjeta grande (izquierda)</span>}
      <Input label="Título" value={config.title} onChange={e => set('title')(e.target.value)} maxLength={120} />
      <Input label="Subtítulo" value={config.subtitle} onChange={e => set('subtitle')(e.target.value)} maxLength={200} />
      <Input label="Texto del botón" value={config.cta_text} onChange={e => set('cta_text')(e.target.value)} placeholder={grilla ? 'Ver más' : undefined} maxLength={40} />
      {grilla
        ? <DestinoField data={destinos} value={config.cta_link} onChange={set('cta_link')} />
        : <Input label="Link del botón" value={config.cta_link} onChange={e => set('cta_link')(e.target.value)} placeholder="/catalogo-premium/mi-slug/productos" maxLength={500} />}
      <ImageField label={grilla ? 'Imagen de la tarjeta grande' : 'Imagen de fondo'} value={config.image_url} onChange={v => set('image_url')(v ?? '')} uploadType="landing" compress boxClassName={styles.imageFieldDropZone} imgClassName={styles.imageFieldPreview} labelClassName={styles.label} />
      {grilla && <p className={styles.heroSizeHint}>Tamaño recomendado: 1200 × 900 (horizontal). En el teléfono se ve la parte del centro.</p>}
      <Input
        label="Video (opcional)"
        value={config.video_url ?? ''}
        onChange={e => set('video_url')(e.target.value || undefined)}
        placeholder="https://youtu.be/… o https://…mp4"
        hint="Acepta un link de YouTube o un archivo de video directo (.mp4/.webm). Si lo dejas vacío, se muestra la imagen de fondo."
        maxLength={500}
      />
      {grilla && tiles.map((tile, i) => (
        <div key={HERO_TILE_LABELS[i]} className={styles.landingSubCard}>
          <div className={styles.formFields}>
            <span className={styles.landingSubCardTitle}>{HERO_TILE_LABELS[i]}</span>
            <ImageField label={i === 0 ? 'Imagen de arriba' : 'Imagen de abajo'} value={tile.image_url} onChange={v => setTile(i, { image_url: v ?? '' })} uploadType="landing" compress removable boxClassName={styles.imageFieldDropZone} imgClassName={styles.imageFieldPreview} labelClassName={styles.label} />
            <p className={styles.heroSizeHint}>Tamaño recomendado: 800 × 600.</p>
            <Input label="Título corto" value={tile.title ?? ''} onChange={e => setTile(i, { title: e.target.value })} maxLength={60} />
            <Input label="Texto del botón" value={tile.cta_text ?? ''} onChange={e => setTile(i, { cta_text: e.target.value })} placeholder="Ver más" maxLength={24} />
            <DestinoField data={destinos} value={tile.cta_link ?? ''} onChange={v => setTile(i, { cta_link: v })} />
          </div>
        </div>
      ))}
    </div>
  )
}

function EventSliderForm({ config, onChange }: { config: EventSliderConfig; onChange: (c: EventSliderConfig) => void }) {
  const setSlide = (i: number, patch: Partial<SlideConfig>) => {
    const slides = config.slides.map((s, idx) => idx === i ? { ...s, ...patch } : s)
    onChange({ ...config, slides })
  }
  const addSlide = () => {
    if (config.slides.length >= 8) return
    onChange({ ...config, slides: [...config.slides, { ...EMPTY_SLIDE }] })
  }
  const removeSlide = (i: number) => {
    if (config.slides.length <= 2) return
    onChange({ ...config, slides: config.slides.filter((_, idx) => idx !== i) })
  }

  return (
    <div className={styles.formFields}>
      {config.slides.map((slide, i) => (
        <div key={i} className={styles.landingSubCard}>
          <div className={styles.landingCardHeader}>
            <span className={styles.landingSubCardTitle}>Slide {i + 1}</span>
            <button
              type="button"
              className={`${styles.landingIconBtn} ${styles.landingIconBtnDanger}`}
              onClick={() => removeSlide(i)}
              disabled={config.slides.length <= 2}
              aria-label={`Eliminar slide ${i + 1}`}
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>
          <div className={styles.formFields}>
            <Input label="Título" value={slide.title} onChange={e => setSlide(i, { title: e.target.value })} maxLength={120} />
            <Input label="Subtítulo" value={slide.subtitle} onChange={e => setSlide(i, { subtitle: e.target.value })} maxLength={200} />
            <Input label="Texto del botón" value={slide.cta_text} onChange={e => setSlide(i, { cta_text: e.target.value })} maxLength={40} />
            <Input label="Link del botón" value={slide.cta_link} onChange={e => setSlide(i, { cta_link: e.target.value })} maxLength={500} />
            <div className={styles.fieldGroup}>
              <label className={styles.label} htmlFor={`ls-slide-theme-${i}`}>Contraste de texto</label>
              <select
                id={`ls-slide-theme-${i}`}
                className={styles.select}
                value={slide.text_theme ?? 'light'}
                onChange={e => setSlide(i, { text_theme: e.target.value === 'dark' ? 'dark' : 'light' })}
              >
                <option value="light">Claro (fondo oscuro)</option>
                <option value="dark">Oscuro (fondo claro)</option>
              </select>
            </div>
            <ImageField label={`Imagen slide ${i + 1}`} value={slide.image_url} onChange={v => setSlide(i, { image_url: v ?? '' })} uploadType="landing" compress boxClassName={styles.imageFieldDropZone} imgClassName={styles.imageFieldPreview} labelClassName={styles.label} />
            {slide.image_url && (
              <SlideMediaEditor
                idPrefix={`slide-${i + 1}`}
                image={slide.image_url}
                mobile={slide.mobile_path ?? null}
                focusX={clampFocus(slide.focus_x)}
                focusY={clampFocus(slide.focus_y)}
                showOn={readShowOn(slide.show_on)}
                uploadType="landing"
                onChange={p => setSlide(i, {
                  ...(p.mobile !== undefined && { mobile_path: p.mobile ?? undefined }),
                  ...(p.focusX !== undefined && { focus_x: p.focusX }),
                  ...(p.focusY !== undefined && { focus_y: p.focusY }),
                  ...(p.showOn !== undefined && { show_on: p.showOn }),
                })}
              />
            )}
          </div>
        </div>
      ))}
      <Button variant="secondary" onClick={addSlide} disabled={config.slides.length >= 8}>
        <Plus size={14} aria-hidden="true" /> Agregar slide ({config.slides.length}/8)
      </Button>
    </div>
  )
}

function CommunityForm({ config, onChange }: { config: CommunityConfig; onChange: (c: CommunityConfig) => void }) {
  const uid = useId()
  // La subida de una foto termina DESPUÉS de renderizar: con el `config` del
  // render que la lanzó, la foto 2 pisaba el texto ya escrito y la foto 1
  // (POST con image_url ""). Todo cambio se compone sobre el último config.
  const latest = useRef(config)
  latest.current = config
  const update = (next: CommunityConfig) => { latest.current = next; onChange(next) }

  const setItem = (i: number, patch: Partial<CommunityItemConfig>) => {
    const items = latest.current.items.map((it, idx) => idx === i ? { ...it, ...patch } : it)
    update({ ...latest.current, items })
  }
  const addItem = () => {
    if (latest.current.items.length >= 4) return
    update({ ...latest.current, items: [...latest.current.items, { ...EMPTY_ITEM }] })
  }
  const removeItem = (i: number) => {
    if (latest.current.items.length <= 2) return
    update({ ...latest.current, items: latest.current.items.filter((_, idx) => idx !== i) })
  }
  const atMin = config.items.length <= 2

  // id propio por campo: Input deriva el id del texto del label, y las fotos
  // compartían "input-producto-etiquetado" (el label de la foto 2 apuntaba a la 1).
  return (
    <div className={styles.formFields}>
      <Input id={`${uid}-heading`} label="Encabezado" value={config.heading} onChange={e => update({ ...latest.current, heading: e.target.value })} maxLength={120} />
      <Input id={`${uid}-subheading`} label="Subtítulo" value={config.subheading} onChange={e => update({ ...latest.current, subheading: e.target.value })} maxLength={200} />
      {config.items.map((item, i) => (
        <div key={i} className={styles.landingSubCard}>
          <div className={styles.landingCardHeader}>
            <span className={styles.landingSubCardTitle}>Foto {i + 1}</span>
            <div className={styles.landingCardControls}>
              {atMin && <span className={styles.landingMinHint}>Mínimo 2 fotos</span>}
              <button
                type="button"
                className={`${styles.landingIconBtn} ${styles.landingIconBtnDanger}`}
                onClick={() => removeItem(i)}
                disabled={atMin}
                aria-label={`Eliminar foto ${i + 1}`}
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className={styles.formFields}>
            <ImageField label={`Foto ${i + 1}`} value={item.image_url} onChange={v => setItem(i, { image_url: v ?? '' })} uploadType="landing" compress boxClassName={styles.imageFieldDropZone} imgClassName={styles.imageFieldPreview} labelClassName={styles.label} />
            <Input id={`${uid}-tag-${i}`} label="Texto de la foto (testimonio o frase)" value={item.product_tag} onChange={e => setItem(i, { product_tag: e.target.value })} maxLength={80} />
          </div>
        </div>
      ))}
      <Button variant="secondary" onClick={addItem} disabled={config.items.length >= 4}>
        <Plus size={14} aria-hidden="true" /> Agregar foto ({config.items.length}/4)
      </Button>
    </div>
  )
}

function CollectionGridForm({ config, onChange }: { config: CollectionGridConfig; onChange: (c: CollectionGridConfig) => void }) {
  const [options, setOptions] = useState<{ id: number; name: string }[]>([])

  useEffect(() => {
    fetch('/api/collections')
      .then(r => r.ok ? r.json() : { collections: [] })
      .then((data: { collections: { id: number; name: string }[] }) => setOptions(data.collections ?? []))
      .catch(() => {})
  }, [])

  return (
    <div className={styles.formFields}>
      <div className={styles.fieldGroup}>
        <label className={styles.label} htmlFor="ls-collection-select">Colección</label>
        <select
          id="ls-collection-select"
          className={styles.select}
          value={config.collection_id || ''}
          onChange={e => onChange({ ...config, collection_id: Number(e.target.value) })}
        >
          <option value="" disabled>Elige una colección…</option>
          {options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      </div>
      {options.length === 0 && (
        <p className={styles.pageSubtitle}>
          No hay colecciones creadas todavía — creá una en la pestaña "Colecciones" primero.
        </p>
      )}
    </div>
  )
}

function StoryForm({ config, onChange }: { config: StoryConfig; onChange: (c: StoryConfig) => void }) {
  return (
    <div className={styles.formFields}>
      <Input label="Etiqueta pequeña" value={config.eyebrow} onChange={e => onChange({ ...config, eyebrow: e.target.value })} placeholder="NUESTRA HISTORIA" maxLength={60} />
      <Input label="Título" value={config.title} onChange={e => onChange({ ...config, title: e.target.value })} maxLength={120} />
      <div className={styles.fieldGroup}>
        <label className={styles.label} htmlFor="story-body">Historia</label>
        <textarea
          id="story-body"
          className={styles.textarea}
          value={config.body}
          onChange={e => onChange({ ...config, body: e.target.value })}
          maxLength={2000}
          rows={6}
        />
      </div>
      <ImageField label="Foto" value={config.image_url} onChange={v => onChange({ ...config, image_url: v ?? '' })} uploadType="landing" compress boxClassName={styles.imageFieldDropZone} imgClassName={styles.imageFieldPreview} labelClassName={styles.label} />
    </div>
  )
}

function AnnouncementPopupForm({ config, onChange }: { config: AnnouncementPopupConfig; onChange: (c: AnnouncementPopupConfig) => void }) {
  return (
    <div className={styles.formFields}>
      <ImageField label="Imagen (obligatoria)" value={config.image_url} onChange={v => onChange({ ...config, image_url: v ?? '' })} uploadType="landing" compress boxClassName={styles.imageFieldDropZone} imgClassName={styles.imageFieldPreview} labelClassName={styles.label} />
      <Input label="Encabezado" value={config.heading} onChange={e => onChange({ ...config, heading: e.target.value })} maxLength={80} />
      <Input
        label="Texto del botón (opcional)"
        value={config.cta_text ?? ''}
        onChange={e => onChange({ ...config, cta_text: e.target.value || undefined })}
        maxLength={40}
      />
      <Input
        label="Link del botón (opcional)"
        value={config.cta_link ?? ''}
        onChange={e => onChange({ ...config, cta_link: e.target.value || undefined })}
        placeholder="/catalogo-premium/mi-slug/productos"
        maxLength={500}
      />
      <Input
        label="Retraso antes de mostrar (segundos)"
        type="number"
        min={0}
        max={15}
        step={0.5}
        value={config.delay_ms / 1000}
        onChange={e => onChange({ ...config, delay_ms: Math.round(Number(e.target.value) * 1000) })}
        hint="0 a 15 segundos"
      />
      <p className={styles.toggleHint}>Cada visitante lo ve una vez. Si cambias la imagen, el encabezado o el botón, es un anuncio nuevo y vuelve a salir una vez a todos.</p>
    </div>
  )
}

/* ── Lista de productos / Lista de categorías ────────────────────────────── */

interface Option { id: number; name: string }

function useOptions(url: string, key: 'products' | 'categories' | 'collections'): Option[] {
  const [options, setOptions] = useState<Option[]>([])
  useEffect(() => {
    fetch(url)
      .then(r => r.ok ? r.json() : {})
      .then((data: Partial<Record<typeof key, Option[]>>) => setOptions(data[key] ?? []))
      .catch(() => {})
  }, [url, key])
  return options
}

// Búsqueda híbrida (convención CLAUDE.md): varias palabras = AND, sin acentos ni mayúsculas.
const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
function matchesAll(name: string, query: string): boolean {
  const n = normalize(name)
  return normalize(query).split(/\s+/).filter(Boolean).slice(0, 5).every(w => n.includes(w))
}

const MAX_RESULTS = 8

function TitleFields({ titulo, subtitulo, onChange }: {
  titulo?: string; subtitulo?: string
  onChange: (patch: { titulo?: string; subtitulo?: string }) => void
}) {
  const uid = useId()
  return (
    <>
      <Input id={`${uid}-titulo`} label="Título (opcional)" value={titulo ?? ''} onChange={e => onChange({ titulo: e.target.value || undefined })} maxLength={120} />
      <Input id={`${uid}-subtitulo`} label="Subtítulo (opcional)" value={subtitulo ?? ''} onChange={e => onChange({ subtitulo: e.target.value || undefined })} maxLength={200} />
    </>
  )
}

function ProductListForm({ config, usedSlots, onChange }: {
  config: ProductListConfig; usedSlots: Set<ProductListSlot>; onChange: (c: ProductListConfig) => void
}) {
  const products    = useOptions('/api/products', 'products')
  const categories  = useOptions('/api/categories', 'categories')
  const collections = useOptions('/api/collections', 'collections')
  const [query, setQuery] = useState('')
  const uid = useId()

  const chosenIds = config.product_ids ?? []
  const nameOf    = (id: number) => products.find(p => p.id === id)?.name ?? `Producto #${id}`
  const results   = query.trim()
    ? products.filter(p => !chosenIds.includes(p.id) && matchesAll(p.name, query)).slice(0, MAX_RESULTS)
    : []
  const source = config.category_id ? `cat:${config.category_id}` : config.collection_id ? `col:${config.collection_id}` : ''

  const setModo = (modo: ProductListConfig['modo']) =>
    onChange({ modo, titulo: config.titulo, subtitulo: config.subtitulo, ...(modo === 'manual' ? { product_ids: [] } : {}) })

  return (
    <div className={styles.formFields}>
      <div className={styles.fieldGroup}>
        <label className={styles.label} htmlFor={`${uid}-slot`}>Dónde se muestra</label>
        <select
          id={`${uid}-slot`}
          className={styles.select}
          value={config.slot ?? ''}
          onChange={e => onChange({ ...config, slot: (e.target.value || undefined) as ProductListSlot | undefined })}
        >
          <option value="">Sección nueva (bloque independiente)</option>
          {PRODUCT_LIST_SLOTS.map(slot => (
            <option key={slot} value={slot} disabled={usedSlots.has(slot)}>
              {SLOT_LABELS[slot]}{usedSlots.has(slot) ? ' (ya en uso)' : ''}
            </option>
          ))}
        </select>
        <p className={styles.pageSubtitle}>
          Una sección ya existente del catálogo (Novedades o una de las 4 columnas finales) reemplaza SU contenido por
          este, sin cambiar cómo se ve. "Sección nueva" la agrega como bloque adicional.
        </p>
      </div>
      <TitleFields titulo={config.titulo} subtitulo={config.subtitulo} onChange={p => onChange({ ...config, ...p })} />
      <div className={styles.segmentGrid}>
        {(['manual', 'automatico'] as const).map(m => (
          <button
            key={m}
            type="button"
            className={`${styles.segmentCard} ${config.modo === m ? styles.segmentCardActive : ''}`}
            onClick={() => config.modo !== m && setModo(m)}
            aria-pressed={config.modo === m}
          >
            <span className={`${styles.segmentCardLabel} ${config.modo === m ? styles.segmentCardLabelActive : ''}`}>
              {m === 'manual' ? 'Manual — elijo los productos' : 'Automático — por categoría o colección'}
            </span>
          </button>
        ))}
      </div>

      {config.modo === 'manual' ? (
        <>
          <Input id={`${uid}-buscar`} label="Buscar producto" value={query} onChange={e => setQuery(e.target.value)} placeholder="Nombre del producto…" maxLength={60} />
          {results.map(p => (
            <Button key={p.id} variant="secondary" onClick={() => { onChange({ ...config, product_ids: [...chosenIds, p.id] }); setQuery('') }} disabled={chosenIds.length >= 20}>
              <Plus size={14} aria-hidden="true" /> {p.name}
            </Button>
          ))}
          {chosenIds.map(id => (
            <div key={id} className={`${styles.landingSubCard} ${styles.landingCardHeader}`}>
              <span className={styles.landingSubCardTitle}>{nameOf(id)}</span>
              <button
                type="button"
                className={`${styles.landingIconBtn} ${styles.landingIconBtnDanger}`}
                onClick={() => onChange({ ...config, product_ids: chosenIds.filter(x => x !== id) })}
                aria-label={`Quitar ${nameOf(id)}`}
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
        </>
      ) : (
        <>
          <div className={styles.fieldGroup}>
            <label className={styles.label} htmlFor={`${uid}-source`}>Mostrar productos de</label>
            <select
              id={`${uid}-source`}
              className={styles.select}
              value={source}
              onChange={e => {
                const [kind, id] = e.target.value.split(':')
                const { category_id: _c, collection_id: _k, ...rest } = config
                onChange({ ...rest, ...(kind === 'cat' ? { category_id: Number(id) } : { collection_id: Number(id) }) })
              }}
            >
              <option value="" disabled>Elige una categoría o colección…</option>
              <optgroup label="Categorías">
                {categories.map(c => <option key={c.id} value={`cat:${c.id}`}>{c.name}</option>)}
              </optgroup>
              <optgroup label="Colecciones">
                {collections.map(c => <option key={c.id} value={`col:${c.id}`}>{c.name}</option>)}
              </optgroup>
            </select>
          </div>
          <Input
            id={`${uid}-cantidad`}
            label="Cantidad máxima"
            type="number"
            min={1}
            max={20}
            value={config.cantidad_maxima ?? 8}
            onChange={e => onChange({ ...config, cantidad_maxima: Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 1)) })}
            hint="Entre 1 y 20 productos"
          />
        </>
      )}
    </div>
  )
}

function CategoryListForm({ config, onChange }: { config: CategoryListConfig; onChange: (c: CategoryListConfig) => void }) {
  const categories = useOptions('/api/categories', 'categories')
  const toggle = (id: number) => onChange({
    ...config,
    category_ids: config.category_ids.includes(id)
      ? config.category_ids.filter(x => x !== id)
      : [...config.category_ids, id].slice(0, 12),
  })

  return (
    <div className={styles.formFields}>
      <TitleFields titulo={config.titulo} subtitulo={config.subtitulo} onChange={p => onChange({ ...config, ...p })} />
      <label className={styles.label}>Categorías a mostrar ({config.category_ids.length}/12)</label>
      <div className={styles.segmentGrid}>
        {categories.map(c => {
          const active = config.category_ids.includes(c.id)
          return (
            <button
              key={c.id}
              type="button"
              className={`${styles.segmentCard} ${active ? styles.segmentCardActive : ''}`}
              onClick={() => toggle(c.id)}
              aria-pressed={active}
            >
              <span className={`${styles.segmentCardLabel} ${active ? styles.segmentCardLabelActive : ''}`}>{c.name}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
