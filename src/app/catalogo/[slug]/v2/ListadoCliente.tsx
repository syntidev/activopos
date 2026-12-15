'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { CatalogSearchBar, CatalogSearchOverlay } from '@/components/catalog/CatalogSearch'
import { CatalogListStatus, CatalogNoResults } from '@/components/catalog/CatalogListExtras'
import { CatalogAutoLoad } from '@/components/catalog/CatalogAutoLoad'
import { useCobroFlags } from '@/components/catalog/CobroFlags'
import { AdaptiveGrid } from '@/components/ui/AdaptiveGrid'
import { NO_SYNONYMS, type SynonymGroups } from '@/lib/search-synonyms'
import { rutaFicha, rutaListado } from '@/lib/catalog/nav'
import { PAGE_SIZE, SORT_OPTIONS, sortCatalog, useCatalogScrollRestore, useCatalogUrlSync, type CatalogSort } from '@/lib/catalog/useCatalogUrlState'
import type { NegocioV2, ProductoV2, SeccionV2, TasaV2 } from '@/types/catalogo-v2'
import { MarcoV2 } from './MarcoV2'
import { Franja } from './Franja'
import { FilaProducto } from './FilaProducto'
import { type EnlacePie } from './Pie'
import { useEnlaceV2 } from './enlaces'
import { useCoincidencia } from './hooks'
import styles from './catalogoV2.module.css'
import fila from './producto.module.css'

interface Props {
  negocio:     NegocioV2
  tasa:        TasaV2
  secciones:   SeccionV2[]
  pie:         EnlacePie[]
  razonSocial: string | null
  sinonimos?:  SynonymGroups
  inicial:     { categoria: string | null; buscar: string; pagina: number; orden: string }
}

/** Fotos del primer pantallazo sin lazy. */
const PRIMERAS = 4

/**
 * Listado y búsqueda del catálogo 360 (/productos): misma estructura que la portada (encabezado de una fila, franja, chips de
 * categoría, filas en teléfono / tarjeta A en computador con AdaptiveGrid) y la misma búsqueda tolerante. Carga incremental
 * de 20 en 20 (la del listado anterior) y estado "no encontrado" con categorías y "¿No lo ves? Pregúntanos".
 * La URL (?buscar=, ?categoria=, ?pagina=) refleja el estado: compartir o recargar deja la misma vista.
 */
export function ListadoCliente({ negocio, tasa, secciones, pie, razonSocial, sinonimos = NO_SYNONYMS, inicial }: Props) {
  const { bsSoloTotal } = useCobroFlags()
  const href = useEnlaceV2()
  useCatalogScrollRestore(negocio.slug)

  const [query, setQuery]         = useState(inicial.buscar)
  const [categoria, setCategoria] = useState<string | null>(
    inicial.categoria && secciones.some(s => s.nombre === inicial.categoria) ? inicial.categoria : null,
  )
  const [cuantos, setCuantos]     = useState(inicial.pagina * PAGE_SIZE)
  const [buscando, setBuscando]   = useState(false)
  const [orden, setOrden]         = useState<CatalogSort>(SORT_OPTIONS.find(o => o.value === inicial.orden)?.value ?? '')

  // La lupa de la ficha llega con #buscar: abre la búsqueda a pantalla completa.
  useEffect(() => {
    if (window.location.hash === '#buscar') {
      setBuscando(true)
      history.replaceState(null, '', window.location.pathname + window.location.search)
    }
  }, [])

  // Otra búsqueda o categoría: vuelve a la primera tanda.
  const cambiarQuery = (v: string): void => { setQuery(v); setCuantos(PAGE_SIZE) }
  useCatalogUrlSync({ buscar: query, categoria, orden, pagina: Math.ceil(cuantos / PAGE_SIZE) }, s => {
    setQuery(s.buscar)
    setOrden(s.orden)
    setCategoria(s.categoria && secciones.some(x => x.nombre === s.categoria) ? s.categoria : null)
    setCuantos(s.pagina * PAGE_SIZE)
  })

  const todos = useMemo(() => secciones.flatMap(s => s.productos), [secciones])
  const porPeso = useMemo(() => new Set(todos.filter(p => p.porPeso).map(p => p.id)), [todos])
  const coincide = useCoincidencia(negocio.slug, query, sinonimos)
  const base: ProductoV2[] = useMemo(
    () => (categoria ? secciones.find(s => s.nombre === categoria)?.productos ?? [] : todos),
    [categoria, secciones, todos],
  )
  // Orden del listado anterior (Recomendados, precio, nombre); agotados siempre al final.
  const lista = useMemo(() => sortCatalog(
    base.filter(coincide).map(p => ({ ...p, name: p.nombre, priceUsd: p.estado === 'consultar' ? 0 : p.precioUsd, outOfStock: p.estado === 'agotado' })),
    orden,
  ), [base, coincide, orden])
  const pagina = lista.slice(0, cuantos)
  const filtrando = query.trim().length > 0

  const hits = useMemo(() => (filtrando ? todos.filter(coincide) : []).map(p => ({
    id: p.id, name: p.nombre, href: href(rutaFicha(p.id)),
    priceUsd: p.estado === 'consultar' ? 0 : p.precioUsd, priceBs: p.precioUsd > 0 ? p.precioUsd * tasa.valor : null,
  })), [filtrando, todos, coincide, href, tasa.valor])

  const comunes = { tasa: tasa.valor, telefono: negocio.telefono, bsSoloTotal }
  const titulo = categoria ?? (filtrando ? 'Resultados' : 'Todos los productos')

  return (
    <MarcoV2
      negocio={negocio}
      tasa={tasa}
      pie={pie}
      razonSocial={razonSocial}
      porPeso={porPeso}
      onBuscar={() => setBuscando(true)}
      barraBusqueda={(
        <div className={styles.barraBusqueda}>
          <CatalogSearchBar value={query} onChange={cambiarQuery} slug={negocio.slug} />
        </div>
      )}
      cabecera={(
        <>
          <Franja negocio={negocio} tasa={tasa} />
          {secciones.length > 1 && (
            <nav className={styles.pestanas} aria-label="Categorías">
              <div className={styles.pestanasPista}>
                {[{ nombre: null as string | null, etiqueta: 'Todo' }, ...secciones.map(s => ({ nombre: s.nombre as string | null, etiqueta: s.nombre }))].map(c => (
                  <Link
                    key={c.etiqueta}
                    href={href(rutaListado({ categoria: c.nombre, buscar: query }))}
                    scroll={false}
                    className={`${styles.pestana} ${categoria === c.nombre ? styles.pestanaActiva : ''}`}
                    aria-current={categoria === c.nombre ? 'true' : undefined}
                    onClick={e => { e.preventDefault(); setCategoria(c.nombre); setCuantos(PAGE_SIZE); window.scrollTo({ top: 0 }) }}
                  >
                    {c.etiqueta}
                  </Link>
                ))}
              </div>
            </nav>
          )}
        </>
      )}
      capas={buscando && (
        <CatalogSearchOverlay slug={negocio.slug} value={query} onChange={cambiarQuery} onClose={() => setBuscando(false)} hits={hits}
          populares={secciones.slice(0, 6).map(s => s.nombre)} />
      )}
    >
      <section className={styles.seccion} aria-labelledby="listado-t">
        <h1 id="listado-t" className={styles.seccionTitulo}>
          {titulo}
          <span className={styles.seccionCant}>{lista.length}</span>
        </h1>

        {lista.length > 1 && (
          <div className={styles.orden} role="radiogroup" aria-label="Ordenar productos">
            {SORT_OPTIONS.map(o => (
              <button key={o.value} type="button" role="radio" aria-checked={orden === o.value}
                className={`${styles.ordenChip} ${orden === o.value ? styles.ordenActivo : ''}`}
                onClick={() => { setOrden(o.value); setCuantos(PAGE_SIZE) }}>
                {o.label}
              </button>
            ))}
          </div>
        )}

        {filtrando && (
          <p className={styles.resultados} role="status">
            {lista.length > 0 ? `Resultados para “${query.trim()}”` : `Sin resultados para “${query.trim()}”.`}
            <button type="button" className={styles.limpiar} onClick={() => cambiarQuery('')}>Ver todo</button>
          </p>
        )}

        {lista.length === 0 ? (
          <CatalogNoResults
            query={query}
            phone={negocio.telefono || null}
            categories={secciones.map(s => ({ name: s.nombre, count: s.productos.length }))}
            onPick={c => { setQuery(''); setCategoria(c); setCuantos(PAGE_SIZE) }}
          />
        ) : (
          <>
            <CatalogListStatus
              shown={pagina.length}
              total={lista.length}
              hideCount={lista.length <= PAGE_SIZE}
              onClear={() => { setQuery(''); setCategoria(null); setOrden(''); setCuantos(PAGE_SIZE) }}
              chips={[
                ...(categoria ? [{ key: 'cat', label: categoria, onRemove: () => setCategoria(null) }] : []),
              ]}
            />
            <AdaptiveGrid max={{ mobile: 1, tablet: 2, desktop: 3, wide: 4 }} className={styles.gridFilas}>
              {pagina.map((p, i) => <FilaProducto key={p.id} producto={p} {...comunes} prioridad={i < PRIMERAS} />)}
            </AdaptiveGrid>
            <CatalogAutoLoad
              shown={pagina.length}
              total={lista.length}
              getRoot={() => null}
              onMore={() => setCuantos(v => v + PAGE_SIZE)}
              Grid={AdaptiveGrid}
              gridClassName={styles.gridFilas}
              cardClassName={fila.fila}
              mediaClassName={fila.foto}
            />
          </>
        )}
      </section>
    </MarcoV2>
  )
}
