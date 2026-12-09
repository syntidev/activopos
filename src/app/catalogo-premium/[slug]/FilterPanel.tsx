'use client'

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { GENERO_FILTROS, GENERO_LABEL, generoCoincide, type GeneroFiltro } from '@/lib/genero'
import type { CatalogBrand, CatalogProduct } from './CatalogoGrid'
import { chipsDeTallas, type ChipTalla } from './tallas'
import { contar, filtrar, type Faceta, type FiltrosTienda } from './facetas'
import { nombreCategoria } from './catalogUtils'
import styles from './catalogo.module.css'

// Panel de filtros de la Tienda: lateral en escritorio, hoja desde abajo en teléfono. Los contadores
// salen del BORRADOR, así "Ver N productos" y cada opción dicen lo que va a pasar al aplicar.
interface PriceRange { min: number; max: number }

export interface PanelAplicar { genero: GeneroFiltro | null; categories: string[]; brands: string[]; tallas: string[]; priceRange: PriceRange | null }

interface FilterPanelProps {
  open:       boolean
  onClose:    () => void
  products:   CatalogProduct[]
  /** Productos que coinciden con la búsqueda escrita (todos si no hay). */
  busqueda:   CatalogProduct[]
  /** Filtros ya aplicados; el panel solo edita género, categorías, marcas, tallas y precio. */
  filtros:    FiltrosTienda
  categories: string[]
  brands:     CatalogBrand[]
  hayGenero:  boolean
  onApply:    (next: PanelAplicar) => void
}

/** Con más marcas que esto aparece el buscador de marcas. */
const MARCAS_CON_BUSCADOR = 8

const plano = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const alternar = <T,>(lista: T[], v: T): T[] => (lista.includes(v) ? lista.filter(x => x !== v) : [...lista, v])

export function FilterPanel({ open, onClose, products, busqueda, filtros, categories, brands, hayGenero, onApply }: FilterPanelProps) {
  const [genero,     setGenero]     = useState<GeneroFiltro | null>(null)
  const [cats,       setCats]       = useState<string[]>([])
  const [marcas,     setMarcas]     = useState<number[]>([])
  const [tallas,     setTallas]     = useState<string[]>([])
  const [min,        setMin]        = useState('')
  const [max,        setMax]        = useState('')
  const [buscaMarca, setBuscaMarca] = useState('')

  // Reabrir siempre arranca desde lo aplicado, no desde un borrador descartado.
  useEffect(() => {
    if (!open) return
    setGenero(filtros.genero); setCats(filtros.cats); setMarcas(filtros.marcas); setTallas(filtros.tallas)
    setMin(filtros.precio ? String(filtros.precio.min) : '')
    setMax(filtros.precio && Number.isFinite(filtros.precio.max) ? String(filtros.precio.max) : '')
    setBuscaMarca('')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al abrir: `filtros` se recrea en cada render del padre
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const desde = parseFloat(min), hasta = parseFloat(max)
  // Sin máximo = "desde X" (la URL ya lo admite como precio=X-inf).
  const precio = !isNaN(desde) && !isNaN(hasta) && hasta > desde ? { min: desde, max: hasta }
    : desde > 0 && max === '' ? { min: desde, max: Infinity } : null
  const borrador: FiltrosTienda = { ...filtros, genero, cats, marcas, tallas, precio }
  // Elegir un filtro limpia el texto del buscador (regla de la Tienda): entonces se cuenta sobre todo el catálogo.
  const base = genero || cats.length || marcas.length || tallas.length ? products : busqueda
  const sin = (f: Faceta): CatalogProduct[] => filtrar(base, borrador, [f])

  const total = filtrar(base, borrador).length
  const sinGenero = sin('genero')
  const porMarca = contar(sin('marcas'), p => (p.brandId == null ? [] : [p.brandId]))
  const porCategoria = contar(sin('cats'), p => (p.categoryName ? [p.categoryName] : []))
  const chips = chipsDeTallas(sin('tallas'))

  // Las opciones en 0 no se muestran (salvo las ya marcadas, para poder quitarlas).
  const conProductos = brands.filter(b => (porMarca.get(b.id) ?? 0) > 0 || marcas.includes(b.id))
  const marcasVisibles = conProductos.filter(b => plano(b.name).includes(plano(buscaMarca.trim())))
  const catsVisibles = categories.filter(c => (porCategoria.get(c) ?? 0) > 0 || cats.includes(c))
  const generos = GENERO_FILTROS.map(g => ({ g, n: sinGenero.filter(p => generoCoincide(p.gender, g)).length }))
    .filter(x => x.n > 0 || genero === x.g)

  const aplicar = (): void => onApply({
    genero, categories: cats, brands: brands.filter(b => marcas.includes(b.id)).map(b => b.name), tallas, priceRange: precio,
  })
  const limpiar = (): void => onApply({ genero: null, categories: [], brands: [], tallas: [], priceRange: null })

  return (
    <>
      <div className={styles.filterPanelOverlay} onClick={onClose} aria-hidden="true" />
      <aside className={styles.filterPanelDrawer} role="dialog" aria-modal="true" aria-label="Filtros">
        <div className={styles.filterPanelHeader}>
          <h2 className={styles.filterPanelTitle}>Filtros</h2>
          <button type="button" className={styles.filterPanelClose} onClick={onClose} aria-label="Cerrar filtros" autoFocus>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.filterPanelBody}>
          {hayGenero && generos.length > 0 && (
            <section className={styles.filterSection} aria-labelledby="filtro-genero">
              <h3 id="filtro-genero" className={styles.filterSectionTitle}>Género</h3>
              <div className={styles.filterSegment} role="group" aria-labelledby="filtro-genero">
                <button type="button" className={styles.filterSegmentBtn} aria-pressed={genero === null} onClick={() => setGenero(null)}>Todos</button>
                {generos.map(({ g, n }) => (
                  <button key={g} type="button" className={styles.filterSegmentBtn} aria-pressed={genero === g} onClick={() => setGenero(g)}>
                    {GENERO_LABEL[g]}
                    <span className={styles.filterCount}>{n}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {conProductos.length > 0 && (
            <section className={styles.filterSection} aria-labelledby="filtro-marca">
              <h3 id="filtro-marca" className={styles.filterSectionTitle}>Marca</h3>
              {conProductos.length > MARCAS_CON_BUSCADOR && (
                <input type="search" className={styles.filterPriceInput} value={buscaMarca} onChange={e => setBuscaMarca(e.target.value)}
                  placeholder="Buscar marca" aria-label="Buscar marca" />
              )}
              <div className={styles.filterCheckboxList}>
                {marcasVisibles.map(b => (
                  <label key={b.id} className={styles.filterCheckboxRow}>
                    <input type="checkbox" className={styles.filterCheckbox} checked={marcas.includes(b.id)} onChange={() => setMarcas(prev => alternar(prev, b.id))} />
                    {b.name}
                    <span className={styles.filterCount}>{porMarca.get(b.id) ?? 0}</span>
                  </label>
                ))}
              </div>
            </section>
          )}

          {(chips.calzado.length > 0 || chips.ropa.length > 0) && (
            <section className={styles.filterSection} aria-labelledby="filtro-talla">
              <h3 id="filtro-talla" className={styles.filterSectionTitle}>Talla</h3>
              {([['Calzado (EU)', chips.calzado], ['Ropa', chips.ropa]] as Array<[string, ChipTalla[]]>).map(([titulo, lista]) => (
                lista.length > 0 && (
                  <div key={titulo} className={styles.tallaGroup}>
                    {chips.calzado.length > 0 && chips.ropa.length > 0 && <span className={styles.tallaGroupLabel}>{titulo}</span>}
                    <div className={styles.tallaChips}>
                      {lista.map(c => {
                        const on = tallas.includes(c.key)
                        return (
                          <button key={c.key} type="button" className={`${styles.tallaChip} ${on ? styles.tallaChipOn : ''}`} aria-pressed={on}
                            onClick={() => setTallas(prev => alternar(prev, c.key))}>
                            <span>{c.key}</span>
                            {c.us && <span className={styles.tallaChipUs}>{c.us}</span>}
                            <span className={styles.tallaChipCount}>{c.count}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              ))}
            </section>
          )}

          <section className={styles.filterSection}>
            <h3 className={styles.filterSectionTitle}>Precio (USD)</h3>
            <div className={styles.filterPriceInputs}>
              <input type="number" inputMode="decimal" className={styles.filterPriceInput} placeholder="Mín" value={min} onChange={e => setMin(e.target.value)} min={0} aria-label="Precio mínimo" />
              <span className={styles.filterPriceSep}>—</span>
              <input type="number" inputMode="decimal" className={styles.filterPriceInput} placeholder="Máx" value={max} onChange={e => setMax(e.target.value)} min={0} aria-label="Precio máximo" />
            </div>
          </section>

          {catsVisibles.length > 0 && (
            <section className={styles.filterSection} aria-labelledby="filtro-categoria">
              <h3 id="filtro-categoria" className={styles.filterSectionTitle}>Categoría</h3>
              <div className={styles.filterCheckboxList}>
                {catsVisibles.map(c => (
                  <label key={c} className={styles.filterCheckboxRow}>
                    <input type="checkbox" className={styles.filterCheckbox} checked={cats.includes(c)} onChange={() => setCats(prev => alternar(prev, c))} />
                    {nombreCategoria(c)}
                    <span className={styles.filterCount}>{porCategoria.get(c) ?? 0}</span>
                  </label>
                ))}
              </div>
            </section>
          )}
        </div>

        <div className={styles.filterPanelFooter}>
          <button type="button" className={styles.filterClearBtn} onClick={limpiar}>Limpiar</button>
          <button type="button" className={styles.filterApplyBtn} onClick={aplicar}>
            Ver {total} {total === 1 ? 'producto' : 'productos'}
          </button>
        </div>
      </aside>
    </>
  )
}
