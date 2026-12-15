'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CatalogSearchBar, CatalogSearchOverlay } from '@/components/catalog/CatalogSearch'
import { useCobroFlags } from '@/components/catalog/CobroFlags'
import { matchesWords, NO_SYNONYMS, type SynonymGroups } from '@/lib/search-synonyms'
import { plano } from '@/lib/catalog-deportes'
import { descartarPedidoRecibido, fmtBs, fmtUsd, guardarPedidoRecibido, leerPedidosRecibidos, redondearKg } from '@/lib/catalog/v2'
import { useCart } from '../CartContext'
import type { PedidoRecibidoV2, ProductoV2 } from '@/types/catalogo-v2'
import type { DatosV2 } from './cargar'
import { Encabezado } from './Encabezado'
import { Pestanas } from './Pestanas'
import { Seccion } from './Seccion'
import { FilaProducto } from './FilaProducto'
import { TarjetaA } from './TarjetaA'
import { BarraPedido } from './BarraPedido'
import { PedidoUnaPantalla } from './PedidoUnaPantalla'
import { PedidoRecibido } from './PedidoRecibido'
import { InfoNegocio } from './InfoNegocio'
import { Pie, type EnlacePie } from './Pie'
import styles from './catalogoV2.module.css'

interface Props {
  datos:       DatosV2
  pie:         EnlacePie[]
  razonSocial: string | null
  sinonimos?:  SynonymGroups
}

const ESCRITORIO = '(min-width: 1024px)'
const MAS_PEDIDOS_ID = 'mas-pedidos'

/** true desde 1024 px. false en el servidor y antes de montar (teléfono primero). */
function useEscritorio(): boolean {
  const [es, setEs] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia(ESCRITORIO)
    const upd = (): void => setEs(mq.matches)
    upd()
    mq.addEventListener('change', upd)
    return () => mq.removeEventListener('change', upd)
  }, [])
  return es
}

const normal = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

/**
 * Catálogo estándar 360 — B (Mostrador rápido) en teléfono, tarjeta A en computador. Una sola página larga: encabezado de una
 * fila, banda de portada, franja con la tasa, pestañas con scroll-spy, "Los más pedidos" y una sección por categoría.
 */
export function CatalogoV2({ datos, pie, razonSocial, sinonimos = NO_SYNONYMS }: Props) {
  const { negocio, tasa, secciones, masPedidos } = datos
  const { bsSoloTotal } = useCobroFlags()
  const { cart, subtotalUsd } = useCart()
  const escritorio = useEscritorio()

  const [query, setQuery]         = useState('')
  const [buscando, setBuscando]   = useState(false)
  const [info, setInfo]           = useState(false)
  const [pedidoAbierto, setPedidoAbierto] = useState(false)
  const [recibido, setRecibido]   = useState<PedidoRecibidoV2 | null>(null)
  const [pendientes, setPendientes] = useState(0)
  const [activa, setActiva]       = useState<string | null>(null)
  const [serverHits, setServerHits] = useState<Set<number>>(() => new Set())

  // El pedido recibido sobrevive a volver de WhatsApp y a recargar (localStorage del negocio, 24 h).
  useEffect(() => {
    const lista = leerPedidosRecibidos(negocio.slug)
    setRecibido(lista[0] ?? null)
    setPendientes(lista.length)
  }, [negocio.slug])

  const onEnviado = useCallback((p: PedidoRecibidoV2): void => {
    guardarPedidoRecibido(negocio.slug, p)
    setRecibido(p)
    setPendientes(leerPedidosRecibidos(negocio.slug).length)
    setPedidoAbierto(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [negocio.slug])
  const cerrarPedido = useCallback(() => setPedidoAbierto(false), [])
  const cerrarInfo = useCallback(() => setInfo(false), [])

  const todos = useMemo(() => secciones.flatMap(s => s.productos), [secciones])
  const porPeso = useMemo(() => new Set(todos.filter(p => p.porPeso).map(p => p.id)), [todos])

  // Búsqueda: código, SKU o "Ref" los resuelve el servidor (misma búsqueda que el POS); nombre y categoría, al instante aquí.
  useEffect(() => {
    const q = query.trim()
    if (q.length < 3) { setServerHits(new Set()); return }
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/catalog/${negocio.slug}/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        if (!r.ok) return
        const j = await r.json() as { results?: Array<{ id: number }> }
        setServerHits(new Set((j.results ?? []).map(h => h.id)))
      } catch { /* sin red: queda el filtro local */ }
    }, 250)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [query, negocio.slug])

  const coincide = useCallback((p: ProductoV2): boolean => {
    const q = query.trim()
    if (!q) return true
    if (serverHits.has(p.id)) return true
    const texto = `${p.nombre} ${p.categoria ?? ''}`
    if (sinonimos.length > 0) return matchesWords(plano(texto), q, sinonimos)
    const t = normal(texto)
    return normal(q).split(/\s+/).filter(Boolean).slice(0, 5).every(w => t.includes(w))
  }, [query, serverHits, sinonimos])

  const visibles = useMemo(
    () => secciones.map(s => ({ ...s, productos: s.productos.filter(coincide) })).filter(s => s.productos.length > 0),
    [secciones, coincide],
  )
  const filtrando = query.trim().length > 0
  const hits = useMemo(() => (filtrando ? todos.filter(coincide) : []).map(p => ({
    id: p.id, name: p.nombre, href: `/catalogo/${negocio.slug}/p/${p.id}`,
    priceUsd: p.estado === 'consultar' ? 0 : p.precioUsd, priceBs: p.precioUsd > 0 ? p.precioUsd * tasa.valor : null,
  })), [filtrando, todos, coincide, negocio.slug, tasa.valor])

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

  // Barra del pedido: unidades y kg por separado (venta por peso).
  const { unidades, kg } = useMemo(() => cart.reduce((acc, i) => (
    i.by_weight === true || (porPeso.has(i.product_id) && i.variant_id === undefined) ? { ...acc, kg: redondearKg(acc.kg + i.qty) } : { ...acc, unidades: acc.unidades + i.qty }
  ), { unidades: 0, kg: 0 }), [cart, porPeso])

  const comunes = { slug: negocio.slug, tasa: tasa.valor, telefono: negocio.telefono, bsSoloTotal }
  let primeras = 0
  const prioridad = (): boolean => primeras++ < 4

  return (
    <div className={styles.pagina}>
      <Encabezado
        negocio={negocio}
        onBuscar={() => setBuscando(true)}
        onInfo={() => setInfo(true)}
        barra={(
          <div className={styles.barraBusqueda}>
            <CatalogSearchBar value={query} onChange={setQuery} slug={negocio.slug} />
          </div>
        )}
      />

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

      <p className={styles.franja} data-testid="franja-tasa">
        <span>Tasa BCV <b>{tasa.valor.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b> · {tasa.fecha}</span>
        {negocio.entrega && (
          <span>
            Delivery{negocio.entrega.tarifaUsd !== null ? ` ${fmtUsd(negocio.entrega.tarifaUsd)} · ${fmtBs(negocio.entrega.tarifaUsd, tasa.valor)}` : negocio.entrega.zonas > 0 ? ' por zona' : ''}
          </span>
        )}
      </p>

      <Pestanas items={pestanas} activa={activa} onIr={irA} />

      <div className={styles.cuerpo}>
        <main className={styles.principal}>
          {recibido && (
            <PedidoRecibido
              pedido={recibido}
              onCerrar={() => {
                descartarPedidoRecibido(negocio.slug, recibido.numero)
                const resto = leerPedidosRecibidos(negocio.slug)
                setRecibido(null); setPendientes(resto.length)
              }}
            />
          )}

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
        </main>

        <aside className={styles.lateral} aria-label="Pedido">
          <PedidoUnaPantalla
            negocio={negocio}
            tasa={tasa}
            porPeso={porPeso}
            abierto={pedidoAbierto}
            escritorio={escritorio}
            onCerrar={cerrarPedido}
            onEnviado={onEnviado}
            pendientes={pendientes}
          />
        </aside>
      </div>

      <Pie slug={negocio.slug} nombre={negocio.nombre} razonSocial={razonSocial} enlaces={pie}
        onBuscar={() => (escritorio ? window.scrollTo({ top: 0, behavior: 'smooth' }) : setBuscando(true))} onInfo={() => setInfo(true)} />

      {!escritorio && !pedidoAbierto && (
        <BarraPedido unidades={unidades} kg={kg} totalUsd={subtotalUsd} tasa={tasa.valor} onVer={() => setPedidoAbierto(true)} />
      )}

      {buscando && (
        <CatalogSearchOverlay slug={negocio.slug} value={query} onChange={setQuery} onClose={() => setBuscando(false)} hits={hits}
          populares={secciones.slice(0, 6).map(s => s.nombre)} />
      )}
      {info && <InfoNegocio negocio={negocio} onCerrar={cerrarInfo} />}
    </div>
  )
}
