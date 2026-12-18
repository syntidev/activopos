'use client'

import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight, Search, Star } from 'lucide-react'
import { Input } from '@/components/ui'
import { plano } from '@/lib/catalog-deportes'
import { esExtra } from '@/lib/pos-modo-cuentas'
import { formatBs, formatUsd } from '@/lib/restaurante'
import { cardPrice, toPOSProduct, type ApiPOSProduct } from '@/lib/pos-products'
import type { ProductForPOS } from '@/lib/pos'
import { priceForMode, variantBases, type PriceMode } from '@/lib/pricing'
import { usePosFavoritos } from '@/hooks/usePosFavoritos'
import { useFijarFavorito } from '@/components/pos/FavoritoFijar'
import s from './ModoCaja.module.css'

type Variante = NonNullable<ProductForPOS['variants']>[number]

interface ConCategoria extends ProductForPOS { category_name: string | null }
interface ApiConCategoria extends ApiPOSProduct { category?: { name: string } | null }

interface ProductosCajaProps {
  rate:        number
  mode:        PriceMode
  /** admin / super_admin: mantener presionado un producto lo fija o quita de Favoritos. El cajero no puede. */
  puedeFijar:  boolean
  onProducto:  (p: ProductForPOS) => void
  onExtra:     (p: ProductForPOS, v: Variante) => void
  /** Clase extra de la grilla (el Modo mesero iguala el alto de las tarjetas con y sin foto). */
  grillaClassName?: string
}

const FAVORITOS = '__favoritos__'
/** Margen (px) para decidir que la fila de categorías ya llegó a un borde (redondeo del scroll en tabletas). */
const BORDE_PX = 4
/** Cuánto avanza la flecha: casi una fila completa, dejando ver el último chip para no perder el hilo. */
const PASO_FILA = 0.8
const DEBOUNCE_MS = 160
/** Palabra de la búsqueda que nombra un extra: 3 letras o más ("huevo", "queso"). */
const MIN_PALABRA_EXTRA = 3

const resumenVariantes = (p: ProductForPOS): string | null => {
  const vs = p.variants ?? []
  if (!p.has_variants || vs.length === 0) return null
  return vs.length <= 3 ? vs.map(v => v.valor).join(' · ') : `${vs.length} variantes`
}

/**
 * Centro del Modo Caja: buscador grande con foco automático, aviso de extras, chips de categoría y grilla.
 * El primer chip es "Favoritos" (GET /api/pos/favoritos, según el ajuste del dueño; abierto por defecto si tiene productos).
 * La búsqueda es la ÚNICA del POS (GET /api/products/search: lib/product-search.ts) con los sinónimos del negocio y,
 * con fuzzy=1, la corrección de 1 error en palabras de 5 letras o más (ver lib/pos-modo-cuentas.ts).
 */
export const ProductosCaja = forwardRef<HTMLInputElement, ProductosCajaProps>(function ProductosCaja(
  { rate, mode, puedeFijar, onProducto, onExtra, grillaClassName }, ref,
) {
  const [todos, setTodos] = useState<ConCategoria[]>([])
  const [cargando, setCargando] = useState(true)
  const [q, setQ] = useState('')
  const [resultados, setResultados] = useState<ProductForPOS[]>([])
  const [corregido, setCorregido] = useState<string | null>(null)
  const [buscando, setBuscando] = useState(false)
  const [categoria, setCategoria] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Categorías en UNA fila deslizable (todos los anchos): las flechas con degradado dicen que hay más a un lado.
  const filaRef = useRef<HTMLDivElement | null>(null)
  const [masIzq, setMasIzq] = useState(false)
  const [masDer, setMasDer] = useState(false)
  const favoritos = usePosFavoritos()
  const fijar = useFijarFavorito(puedeFijar)

  useEffect(() => {
    fetch('/api/products?available=true')
      .then(r => r.json())
      .then((d: { products?: ApiConCategoria[] }) => setTodos((d.products ?? []).map(p => ({ ...toPOSProduct(p), category_name: p.category?.name ?? null }))))
      .catch(() => setTodos([]))
      .finally(() => setCargando(false))
  }, [])

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current)
    const texto = q.trim()
    if (!texto) { setResultados([]); setCorregido(null); setBuscando(false); return }
    setBuscando(true)
    const ctrl = new AbortController()
    timer.current = setTimeout(() => {
      fetch(`/api/products/search?q=${encodeURIComponent(texto)}&limit=30&fuzzy=1`, { signal: ctrl.signal })
        .then(r => r.json())
        .then((d: { products?: ApiPOSProduct[]; corregido_a?: string }) => {
          setResultados((d.products ?? []).map(toPOSProduct))
          setCorregido(d.corregido_a ?? null)
        })
        .catch(() => { /* abortada o sin red: se queda lo anterior */ })
        .finally(() => setBuscando(false))
    }, DEBOUNCE_MS)
    return () => { ctrl.abort(); if (timer.current) clearTimeout(timer.current) }
  }, [q])

  // Los ids salen del endpoint ya filtrados (activos y disponibles en POS); se pintan con el producto ya cargado.
  const favoritosLista = useMemo(() => {
    const porId = new Map(todos.map(p => [p.id, p]))
    return favoritos.items.map(f => porId.get(f.id)).filter((p): p is ConCategoria => !!p)
  }, [todos, favoritos.items])

  const categorias = useMemo(() => {
    const set = new Set<string>()
    todos.forEach(p => { if (p.category_name) set.add(p.category_name) })
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'))
  }, [todos])

  const medirFila = useCallback((): void => {
    const el = filaRef.current
    if (!el) { setMasIzq(false); setMasDer(false); return }
    setMasIzq(el.scrollLeft > BORDE_PX)
    setMasDer(el.scrollLeft + el.clientWidth < el.scrollWidth - BORDE_PX)
  }, [])
  const hayFila = !q.trim()
  useEffect(() => {
    const el = filaRef.current
    medirFila()
    if (!el) return
    const ro = new ResizeObserver(medirFila)
    ro.observe(el)
    return () => ro.disconnect()
  }, [medirFila, hayFila, categorias.length])
  const deslizar = (sentido: 1 | -1): void => {
    const el = filaRef.current
    if (!el) return
    const suave = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollBy({ left: sentido * el.clientWidth * PASO_FILA, behavior: suave ? 'smooth' : 'auto' })
  }

  // Chip inicial: "Favoritos" si tiene productos; si no, todo el menú.
  const categoriaEfectiva = categoria ?? (favoritosLista.length > 0 ? FAVORITOS : '')
  const visibles: ProductForPOS[] = q.trim()
    ? resultados
    : categoriaEfectiva === FAVORITOS ? favoritosLista
      : categoriaEfectiva ? todos.filter(p => p.category_name === categoriaEfectiva) : todos

  // "huevo" coincide con la variante Huevo de un producto Extra: botones grandes que suman a la cuenta bajo el plato anterior.
  const extras = useMemo(() => {
    const palabras = plano(q).split(/\s+/).filter(w => w.length >= MIN_PALABRA_EXTRA)
    if (palabras.length === 0) return [] as { producto: ProductForPOS; variante: Variante }[]
    const fuente = new Map<number, ProductForPOS>()
    for (const p of [...resultados, ...todos]) if (esExtra(p.name) && !fuente.has(p.id)) fuente.set(p.id, p)
    const out: { producto: ProductForPOS; variante: Variante }[] = []
    fuente.forEach(p => (p.variants ?? []).forEach(v => {
      if (palabras.some(w => plano(v.valor).includes(w))) out.push({ producto: p, variante: v })
    }))
    return out.slice(0, 6)
  }, [q, resultados, todos])

  // Misma regla de precio que la línea del ticket y el servidor (lib/pricing.ts).
  const precioVariante = (p: ProductForPOS, v: Variante): number => priceForMode(variantBases(p, { precio_extra: v.precio_extra, price_usd: v.price_usd ?? null, divisa_price_usd: v.divisa_price_usd ?? null }, p.sale_mode), mode).price

  const limpiar = (): void => { setQ(''); setResultados([]); setCorregido(null) }
  const agregar = (p: ProductForPOS): void => { onProducto(p); limpiar() }
  const agregarExtra = (p: ProductForPOS, v: Variante): void => { onExtra(p, v); limpiar() }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Escape') { limpiar(); return }
    if (e.key !== 'Enter' || buscando || !q.trim()) return
    e.preventDefault()
    if (extras.length > 0) agregarExtra(extras[0].producto, extras[0].variante)
    else if (resultados.length > 0) agregar(resultados[0])
  }

  const palabraExtra = plano(q).split(/\s+/).find(w => w.length >= MIN_PALABRA_EXTRA) ?? q.trim()

  return (
    <>
      <div className={`${s.cabezaColumna} ${s.productosCabecera}`}>
        <h2 className={s.columnaTitulo}>Productos</h2>
        <div className={s.buscadorGrande}>
          <Input
            ref={ref}
            type="search"
            value={q}
            onChange={e => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Buscar plato, bebida o extra…"
            aria-label="Buscar producto"
            leftIcon={<Search size={22} aria-hidden="true" />}
            autoComplete="off"
            maxLength={60}
            autoFocus
            data-testid="caja-buscar"
          />
        </div>
        {corregido && q.trim() && (
          <p className={s.avisoTexto} role="status">Mostrando resultados para <b>«{corregido}»</b></p>
        )}
        {extras.length > 0 && (
          <div className={s.avisoExtra} data-testid="aviso-extra">
            <p className={s.avisoTexto}><b>«{palabraExtra}» es un extra</b> · se suma a la línea seleccionada</p>
            <div className={s.extras}>
              {extras.map(({ producto, variante }) => (
                // ui-ok: botón grande de extra (precio a la derecha), objetivo táctil ≥ 56 px
                <button key={`${producto.id}-${variante.id}`} type="button" className={s.extraBoton} onClick={() => agregarExtra(producto, variante)}>
                  {variante.valor}
                  <span className={s.extraPrecio}>+{formatUsd(precioVariante(producto, variante))}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {hayFila && (
          <div className={s.categoriasMarco}>
            <div className={s.categorias} role="group" aria-label="Categorías" ref={filaRef} onScroll={medirFila}>
              {/* ui-ok: chip de categoría conmutable */}
              <button type="button" className={s.chip} aria-pressed={categoriaEfectiva === FAVORITOS} onClick={() => setCategoria(FAVORITOS)} data-testid="chip-favoritos">
                <Star size={16} aria-hidden="true" />Favoritos
              </button>
              {/* ui-ok: chip de categoría conmutable */}
              <button type="button" className={s.chip} aria-pressed={categoriaEfectiva === ''} onClick={() => setCategoria('')}>Todo</button>
              {categorias.map(c => (
                // ui-ok: chip de categoría conmutable
                <button key={c} type="button" className={s.chip} aria-pressed={categoriaEfectiva === c} onClick={() => setCategoria(c)}>{c}</button>
              ))}
            </div>
            {masIzq && (
              // ui-ok: flecha de la fila de categorías (degradado + círculo), zona táctil de 56 × 44
              <button type="button" className={`${s.categoriasFlecha} ${s.categoriasFlechaIzq}`} onClick={() => deslizar(-1)} aria-label="Ver categorías anteriores" tabIndex={-1} data-testid="categorias-menos">
                <span className={s.categoriasFlechaIcono}><ChevronLeft size={18} aria-hidden="true" /></span>
              </button>
            )}
            {masDer && (
              // ui-ok: flecha de la fila de categorías (degradado + círculo), zona táctil de 56 × 44
              <button type="button" className={`${s.categoriasFlecha} ${s.categoriasFlechaDer}`} onClick={() => deslizar(1)} aria-label="Ver más categorías" tabIndex={-1} data-testid="categorias-mas">
                <span className={s.categoriasFlechaIcono}><ChevronRight size={18} aria-hidden="true" /></span>
              </button>
            )}
          </div>
        )}
      </div>

      <div className={s.scroll}>
        {cargando ? <p className={s.cargando}>Cargando el menú…</p>
          : visibles.length === 0 ? (
            <p className={s.cargando}>{q.trim() ? (buscando ? 'Buscando…' : `Nada coincide con «${q.trim()}».`)
              : categoriaEfectiva === FAVORITOS ? (favoritos.cargando ? 'Cargando favoritos…' : 'Aún no hay favoritos: fíjalos con la estrella en Productos o se llenan solos con lo que más vendes.')
              : 'No hay productos en esta categoría.'}</p>
          ) : (
            <div className={`${s.grilla}${grillaClassName ? ` ${grillaClassName}` : ''}`} data-testid="caja-grilla">
              {visibles.map(p => {
                const { price } = cardPrice(p, mode)
                const sinStock = p.sale_mode !== 'service' && (p.stock?.net_qty ?? 0) <= 0
                const variantes = resumenVariantes(p)
                return (
                  // ui-ok: tarjeta de producto tocable (misma regla de stock que ProductCard); agotada se ve atenuada, no se esconde
                  <button key={p.id} type="button" className={s.tarjeta} onClick={() => agregar(p)} disabled={sinStock} data-testid="caja-producto" data-foto={p.image_path ? '1' : '0'} aria-label={`Agregar ${p.name}`} {...fijar.gesto(p)}>
                    {/* Con foto: miniatura de proporción fija. Sin foto: tarjeta compacta de texto, sin ícono de relleno. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {p.image_path && <img src={p.image_path} alt="" className={s.tarjetaFoto} loading="lazy" decoding="async" draggable={false} />}
                    {fijar.esFijado(p) && <Star size={14} className={s.tarjetaEstrella} aria-label="Favorito" />}
                    <span className={s.tarjetaTexto}>
                      <span className={s.tarjetaNombre}>{p.name}</span>
                      {variantes && <span className={s.tarjetaVariantes}>· {variantes}</span>}
                      {sinStock && <span className={s.tarjetaAgotado}>Agotado</span>}
                    </span>
                    <span className={s.tarjetaPrecio}>
                      <span className={s.tarjetaUsd}>{formatUsd(price)}</span>
                      <span className={s.tarjetaBs}>{formatBs(price * rate)}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
      </div>
      {fijar.menu}
      <p className={s.pista}>Escribe como lo dices: <b>«smash»</b>, <b>«coca»</b>, <b>«huevo»</b>. Un error de tipeo también encuentra.</p>
    </>
  )
})
