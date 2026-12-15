'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CatalogSearchBar, CatalogSearchOverlay } from '@/components/catalog/CatalogSearch'
import { useCobroFlags } from '@/components/catalog/CobroFlags'
import { NO_SYNONYMS, type SynonymGroups } from '@/lib/search-synonyms'
import { rutaFicha } from '@/lib/catalog/nav'
import { useCatalogScrollRestore } from '@/lib/catalog/useCatalogUrlState'
import type { DatosV2 } from './cargar'
import { Pestanas } from './Pestanas'
import { Seccion } from './Seccion'
import { FilaProducto } from './FilaProducto'
import { TarjetaA } from './TarjetaA'
import { MarcoV2 } from './MarcoV2'
import { Franja } from './Franja'
import { type EnlacePie } from './Pie'
import { useEnlaceV2 } from './enlaces'
import { useCoincidencia } from './hooks'
import styles from './catalogoV2.module.css'

interface Props {
  datos:       DatosV2
  pie:         EnlacePie[]
  razonSocial: string | null
  sinonimos?:  SynonymGroups
}

const MAS_PEDIDOS_ID = 'mas-pedidos'

/**
 * Catálogo estándar 360 — B (Mostrador rápido) en teléfono, tarjeta A en computador. Una sola página larga: encabezado de una
 * fila, banda de portada, franja con la tasa, pestañas con scroll-spy, "Los más pedidos" y una sección por categoría.
 * Encabezado, pedido, barra y pie vienen del marco común (MarcoV2), el mismo del listado y la ficha.
 */
export function CatalogoV2({ datos, pie, razonSocial, sinonimos = NO_SYNONYMS }: Props) {
  const { negocio, tasa, secciones, masPedidos } = datos
  const { bsSoloTotal } = useCobroFlags()
  const href = useEnlaceV2()
  useCatalogScrollRestore(negocio.slug)

  const [query, setQuery]         = useState('')
  const [buscando, setBuscando]   = useState(false)
  const [activa, setActiva]       = useState<string | null>(null)

  const todos = useMemo(() => secciones.flatMap(s => s.productos), [secciones])
  const porPeso = useMemo(() => new Set(todos.filter(p => p.porPeso).map(p => p.id)), [todos])
  const coincide = useCoincidencia(negocio.slug, query, sinonimos)

  const visibles = useMemo(
    () => secciones.map(s => ({ ...s, productos: s.productos.filter(coincide) })).filter(s => s.productos.length > 0),
    [secciones, coincide],
  )
  const filtrando = query.trim().length > 0
  const hits = useMemo(() => (filtrando ? todos.filter(coincide) : []).map(p => ({
    id: p.id, name: p.nombre, href: href(rutaFicha(p.id)),
    priceUsd: p.estado === 'consultar' ? 0 : p.precioUsd, priceBs: p.precioUsd > 0 ? p.precioUsd * tasa.valor : null,
  })), [filtrando, todos, coincide, href, tasa.valor])

  const pestanas = useMemo(() => [
    ...(masPedidos.length > 0 && !filtrando ? [{ id: MAS_PEDIDOS_ID, nombre: 'Los más pedidos' }] : []),
    ...visibles.map(s => ({ id: s.id, nombre: s.nombre })),
  ], [masPedidos.length, filtrando, visibles])

  // Scroll-spy: la pestaña activa es la sección que cruza la franja bajo el encabezado y las pestañas.
  const refs = useRef<Map<string, HTMLElement>>(new Map())
  const registrar = (id: string) => (el: HTMLElement | null): void => { if (el) refs.current.set(id, el); else refs.current.delete(id) }
  const saltando = useRef(false)
  useEffect(() => {
    const obs = new IntersectionObserver(entradas => {
      if (saltando.current) return
      const vis = entradas.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      const id = vis?.target.getAttribute('data-seccion')
      if (id) setActiva(id)
    }, { rootMargin: '-120px 0px -60% 0px', threshold: 0 })
    refs.current.forEach(el => obs.observe(el))
    return () => obs.disconnect()
  }, [pestanas])

  const irA = useCallback((id: string): void => {
    const el = refs.current.get(id)
    if (!el) return
    setActiva(id)
    saltando.current = true
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    window.setTimeout(() => { saltando.current = false }, 700)
    history.replaceState(null, '', `#${id}`)
  }, [])

  const comunes = { tasa: tasa.valor, telefono: negocio.telefono, bsSoloTotal }
  let primeras = 0
  const prioridad = (): boolean => primeras++ < 4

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
          <CatalogSearchBar value={query} onChange={setQuery} slug={negocio.slug} />
        </div>
      )}
      cabecera={(
        <>
          {negocio.portada && (
            <div className={styles.banda}>
              <img
                src={negocio.portada.src}
                srcSet={negocio.portada.srcSet}
                sizes="100vw"
                alt={`Portada de ${negocio.nombre}`}
                fetchPriority="high"
                loading="eager"
                decoding="async"
                width={1200}
                height={400}
              />
            </div>
          )}

          <Franja negocio={negocio} tasa={tasa} />

          <Pestanas items={pestanas} activa={activa} onIr={irA} />
        </>
      )}
      capas={buscando && (
        <CatalogSearchOverlay slug={negocio.slug} value={query} onChange={setQuery} onClose={() => setBuscando(false)} hits={hits}
          populares={secciones.slice(0, 6).map(s => s.nombre)} />
      )}
    >
      {filtrando && (
        <p className={styles.resultados} role="status">
          {visibles.length > 0 ? `Resultados para “${query.trim()}”` : `Sin resultados para “${query.trim()}”.`}
          <button type="button" className={styles.limpiar} onClick={() => setQuery('')}>Ver todo</button>
        </p>
      )}

      {masPedidos.length > 0 && !filtrando && (
        <Seccion id={MAS_PEDIDOS_ID} ref={registrar(MAS_PEDIDOS_ID)} titulo="Los más pedidos" tipo="tarjetas"
          max={{ mobile: 2, tablet: 4, desktop: 4 }}>
          {masPedidos.map(p => <TarjetaA key={p.id} producto={p} {...comunes} prioridad={prioridad()} />)}
        </Seccion>
      )}

      {visibles.map(s => (
        <Seccion key={s.id} id={s.id} ref={registrar(s.id)} titulo={s.nombre} cantidad={s.productos.length} tipo="filas"
          max={{ mobile: 1, tablet: 2, desktop: 3, wide: 4 }}>
          {s.productos.map(p => <FilaProducto key={p.id} producto={p} {...comunes} prioridad={prioridad()} />)}
        </Seccion>
      ))}
    </MarcoV2>
  )
}
