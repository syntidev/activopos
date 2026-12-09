import { z } from 'zod'

// Fase 1 de Landing Sections — Disciplinas/Arma-tu-equipo/Barra-de-marcas
// quedan para Fase 2. El layout de cada tipo NO es editable por el usuario,
// solo el contenido de `config` — validado aquí, nunca confiado del cliente.
export const SECTION_TYPES = ['hero', 'event_slider', 'community', 'story', 'collection_grid', 'announcement_popup', 'product_list', 'category_list'] as const
export type SectionType = typeof SECTION_TYPES[number]

const trimmed = (max: number) => z.string().trim().min(1).max(max)
// Igual que trimmed(), pero sin min(1) -- para texto que el dueño puede dejar
// vacío a propósito (ej. un banner solo-imagen, sin título ni subtítulo).
const optionalText = (max: number) => z.string().trim().max(max)

// Cajas fijas del layout de catalogo-premium que un product_list puede
// "adoptar" en vez de renderizarse como bloque nuevo -- ver comentario en
// el schema product_list más abajo. Un solo dueño por slot: el admin
// (TabLanding.tsx) deshabilita el slot ya tomado por otra sección.
export const PRODUCT_LIST_SLOTS = ['novedades', 'columna_1', 'columna_2', 'columna_3', 'columna_4'] as const
export type ProductListSlot = typeof PRODUCT_LIST_SLOTS[number]

// image_url: solo assets propios (mismo patrón que logo_path en
// config/business/route.ts) — nunca una URL externa, cierra el vector de
// stored-XSS/hotlinking que un string sin validar de esquema dejaba abierto.
export const imagePath = () =>
  trimmed(500).refine(
    v => v.startsWith('/uploads/') || v.startsWith('/storage/tenants/'),
    'image_url debe ser una ruta interna (/uploads/... o /storage/tenants/...)',
  )

// cta_link: ruta interna del catálogo o URL externa http(s) (WhatsApp,
// Instagram, etc.) — nunca javascript:/data:/otro esquema ejecutable.
// '//host' explícitamente excluido de la rama "ruta interna": el navegador
// lo resuelve como protocol-relative (sale del sitio), no es lo que
// "ruta interna" promete — hallazgo de revisión automática, cierre real
// aunque no era el vector de XSS que reportó (ese ya estaba bloqueado por
// el whitelist de protocol de abajo).
const linkUrl = (max: number) =>
  trimmed(max).refine(v => {
    if (v.startsWith('/') && !v.startsWith('//')) return true
    try { return ['http:', 'https:'].includes(new URL(v).protocol) } catch { return false }
  }, 'Link inválido: debe ser una ruta interna o una URL http(s)')

// Link opcional: vacío es válido (sin botón); si trae texto, debe pasar linkUrl.
const optionalLink = (max: number) => z.union([z.string().trim().max(0), linkUrl(max)])

const httpUrl = (max: number) =>
  trimmed(max).refine(v => {
    try { return ['http:', 'https:'].includes(new URL(v).protocol) } catch { return false }
  }, 'URL inválida: debe ser http(s)')

const SlideSchema = z.object({
  // Bug real 2026-10-05 (tenant OnBike): el dueño agregó un slide solo-imagen,
  // borró título/subtítulo y el guardado quedaba rechazado por min(1) -- la UI
  // solo avisaba "Error al guardar." genérico (ver TabLanding.tsx patchSection),
  // así que el fallo parecía silencioso. Opcionales a propósito: cta_text/
  // cta_link/image_url siguen requeridos, un slide siempre necesita imagen y CTA.
  title:     optionalText(120),
  subtitle:  optionalText(200),
  cta_text:  trimmed(40),
  cta_link:  linkUrl(500),
  image_url: imagePath(),
  // Contraste del texto/CTA sobre el fondo de ESTE slide -- 'light' (blanco,
  // default, banners oscuros) | 'dark' (texto oscuro, banners claros).
  // Leído del slide, nunca asumido fijo -- fondos claros con texto blanco
  // vuelven el CTA ilegible.
  text_theme: z.enum(['light', 'dark']).optional(),
  // Imagen: imagen móvil opcional (4:5), punto de enfoque en % y dónde mostrar el slide. Sin cambio de esquema de DB: viven en este JSON.
  mobile_path: imagePath().optional(),
  focus_x:     z.number().min(0).max(100).optional(),
  focus_y:     z.number().min(0).max(100).optional(),
  show_on:     z.enum(['all', 'desktop', 'mobile']).optional(),
}).strict()

const CommunityItemSchema = z.object({
  image_url:   imagePath(),
  product_tag: trimmed(80),
}).strict()

// Tarjeta pequeña del hero en Grilla. image_url '' = hueco aún sin foto (conserva
// su posición arriba/abajo); el renderer la omite.
const HeroTileSchema = z.object({
  image_url: z.union([z.literal(''), imagePath()]),
  title:     optionalText(60).optional(),
  cta_text:  optionalText(24).optional(),
  cta_link:  optionalLink(500).optional(),
}).strict()

// Un schema estricto por tipo — rechaza cualquier campo no declarado (mismo
// patrón de whitelisting que catalog/[slug]/order).
export const CONFIG_SCHEMAS = {
  hero: z.object({
    // Texto decorativo opcional: sin título/subtítulo solo se ve la imagen; sin cta_text o cta_link no hay botón.
    title:     optionalText(120),
    subtitle:  optionalText(200),
    cta_text:  optionalText(40),
    cta_link:  optionalLink(500),
    image_url: imagePath(),
    video_url: httpUrl(500).optional(),
    // Ausente = 'clasico': los heros guardados antes de Grilla no cambian.
    layout:    z.enum(['clasico', 'grilla']).optional(),
    tiles:     z.array(HeroTileSchema).max(2).optional(),
  }).strict(),
  event_slider: z.object({
    // Techo subido 5→8 (sprint 2026-09-18): rotar ediciones históricas del
    // Gran Fondo sin saturar. Número no confirmado por Carlos — ajustable.
    slides: z.array(SlideSchema).min(2).max(8),
  }).strict(),
  community: z.object({
    heading:    optionalText(120),
    subheading: optionalText(200),
    items:      z.array(CommunityItemSchema).min(2).max(4),
  }).strict(),
  story: z.object({
    eyebrow:   optionalText(60),
    title:     optionalText(120),
    body:      trimmed(2000), // el cuerpo es el contenido de la sección: sigue obligatorio
    image_url: imagePath(),
  }).strict(),
  // Solo guarda la referencia a la colección — el renderer resuelve nombre y
  // productos server-side vía Prisma directo (ver catalogo-premium/[slug]/page.tsx),
  // igual que el resto del catálogo. Nada de eso se valida ni se guarda acá.
  collection_grid: z.object({
    collection_id: z.number().int().positive(),
  }).strict(),
  // image_url SIN .optional() a propósito — un popup sin foto no se puede
  // guardar desde el admin (nota de diseño del sprint).
  announcement_popup: z.object({
    image_url: imagePath(),
    heading:   optionalText(80),
    cta_text:  optionalText(40).optional(),
    cta_link:  optionalLink(500).optional(),
    delay_ms:  z.number().int().min(0).max(15000).default(2500),
  }).strict(),
  // modo='manual': product_ids en el orden exacto que el admin definió (el
  // array ES el orden, no se reordena). modo='automatico': category_id O
  // collection_id (nunca ambos) + cantidad_maxima -- el renderer resuelve
  // los productos reales server-side (mismo patrón que collection_grid ya
  // usa), acá solo se valida y guarda la referencia.
  // slot: cuando está presente, esta sección NO se renderiza como bloque
  // nuevo -- reemplaza el contenido de una caja YA EXISTENTE del layout fijo
  // (Novedades o una de las 4 columnas finales), sin tocar su diseño. Sin
  // slot (default), sigue siendo un bloque editorial independiente, mismo
  // comportamiento de siempre.
  product_list: z.object({
    modo:            z.enum(['manual', 'automatico']),
    product_ids:     z.array(z.number().int().positive()).max(20).optional(),
    category_id:     z.number().int().positive().optional(),
    collection_id:   z.number().int().positive().optional(),
    cantidad_maxima: z.number().int().min(1).max(20).optional(),
    titulo:          optionalText(120).optional(),
    subtitulo:       optionalText(200).optional(),
    slot:            z.enum(PRODUCT_LIST_SLOTS).optional(),
  }).strict().refine(d => {
    if (d.modo === 'manual') return !!d.product_ids?.length
    return (d.category_id != null) !== (d.collection_id != null)
  }, { message: "modo 'manual' requiere product_ids (mínimo 1); modo 'automatico' requiere category_id O collection_id, no ambos" }),
  // category_ids en el orden exacto que el admin eligió. Nombre + foto
  // representativa se resuelven server-side desde Category (image_url
  // propio si lo tiene, si no la del primer producto) -- ningún dato nuevo
  // que guardar acá aparte del array.
  category_list: z.object({
    category_ids: z.array(z.number().int().positive()).min(1).max(12),
    titulo:       optionalText(120).optional(),
    subtitulo:    optionalText(200).optional(),
  }).strict(),
} satisfies Record<SectionType, z.ZodTypeAny>

export function isSectionType(value: string): value is SectionType {
  return (SECTION_TYPES as readonly string[]).includes(value)
}

// Tipos derivados de los schemas — una sola fuente de verdad para el
// renderer (catálogo público) y el formulario de admin, cero forma duplicada.
export type HeroConfig               = z.infer<typeof CONFIG_SCHEMAS.hero>
export type HeroTileConfig           = NonNullable<HeroConfig['tiles']>[number]
export type EventSliderConfig        = z.infer<typeof CONFIG_SCHEMAS.event_slider>
export type CommunityConfig          = z.infer<typeof CONFIG_SCHEMAS.community>
export type StoryConfig              = z.infer<typeof CONFIG_SCHEMAS.story>
export type CollectionGridConfig     = z.infer<typeof CONFIG_SCHEMAS.collection_grid>
export type AnnouncementPopupConfig  = z.infer<typeof CONFIG_SCHEMAS.announcement_popup>
export type ProductListConfig        = z.infer<typeof CONFIG_SCHEMAS.product_list>
export type CategoryListConfig       = z.infer<typeof CONFIG_SCHEMAS.category_list>
export type SlideConfig              = EventSliderConfig['slides'][number]
export type CommunityItemConfig      = CommunityConfig['items'][number]

export interface CollectionGridProduct {
  id:        number
  name:      string
  image:     string | null
  priceUsd:  number
  priceBs:   number | null
  divisaUsd: number | null
  hasVariants: boolean
  catalogVisibility: 'visible' | 'on_request' | 'hidden'
}

// Config enriquecida solo para el renderer (nunca se guarda así en DB): a
// {collection_id} validado arriba, page.tsx le suma nombre + productos
// resueltos por Prisma server-side antes de pasarlo al client component.
export type CollectionGridRenderConfig = CollectionGridConfig & {
  collection_name: string
  products:        CollectionGridProduct[]
}

export type RenderableLandingSection =
  | { id: number; order: number; type: 'hero';               config: HeroConfig }
  | { id: number; order: number; type: 'event_slider';       config: EventSliderConfig }
  | { id: number; order: number; type: 'community';          config: CommunityConfig }
  | { id: number; order: number; type: 'story';              config: StoryConfig }
  | { id: number; order: number; type: 'collection_grid';    config: CollectionGridRenderConfig }
  | { id: number; order: number; type: 'announcement_popup'; config: AnnouncementPopupConfig }
  | { id: number; order: number; type: 'product_list';        config: ProductListConfig & { products: CollectionGridProduct[] } }
  | { id: number; order: number; type: 'category_list';       config: CategoryListConfig & { categories: { name: string; image: string | null }[] } }
