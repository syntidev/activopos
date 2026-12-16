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
import { Portada } from './Portada'
import { type EnlacePie } from './Pie'
import { useEnlaceV2 } from './enlaces'
import { desplazamiento, useCoincidencia } from './hooks'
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
 * fila, portada (o cabecera simple sin portada propia), franja con la tasa, pestañas con scroll-spy, "Los más pedidos" y una sección por categoría.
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

  // Scroll-spy: la pestaña activa es la ÚLTIMA sección cuyo inicio ya pasó bajo el encabezado y las pestañas; al llegar al final
  // de la página, la última sección (una sección corta al final nunca alcanza la franja superior). Un cálculo por cuadro.
  const refs = useRef<Map<string, HTMLElement>>(new Map())
  const registrar = (id: string) => (el: HTMLElement | null): void => { if (el) refs.current.set(id, el); else refs.current.delete(id) }
  const saltando = useRef(false)
  useEffect(() => {
    let cuadro = 0
    const calcular = (): void => {
      cuadro = 0
      if (saltando.current) return
      const secciones = Array.from(refs.current.values()).sort((a, b) => a.offsetTop - b.offsetTop)
      if (secciones.length === 0) return
      const raiz = document.documentElement
      const alFinal = window.scrollY + window.innerHeight >= raiz.scrollHeight - 2
      // La franja es la misma a la que salta una pestaña: el scroll-margin-top de las secciones (encabezado + pestañas).
      const linea = parseFloat(getComputedStyle(secciones[0]).scrollMarginTop || '0') + 1
      let actual: HTMLElement | null = null
      for (const el of secciones) if (el.getBoundingClientRect().top <= linea) actual = el
      if (alFinal) actual = secciones[secciones.length - 1]
      // Por encima de la primera sección (portada, franja) ninguna pestaña queda marcada.
      setActiva(actual?.getAttribute('data-seccion') ?? null)
    }
    const alMover = (): void => { if (!cuadro) cuadro = window.requestAnimationFrame(calcular) }
    calcular()
    window.addEventListener('scroll', alMover, { passive: true })
    window.addEventListener('resize', alMover)
    return () => {
      window.removeEventListener('scroll', alMover)
      window.removeEventListener('resize', alMover)
      if (cuadro) window.cancelAnimationFrame(cuadro)
    }
  }, [pestanas])

  const irA = useCallback((id: string): void => {
    const el = refs.current.get(id)
    if (!el) return
    setActiva(id)
    saltando.current = true
    el.scrollIntoView({ behavior: desplazamiento(), block: 'start' })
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
          <Portada negocio={negocio} />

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
