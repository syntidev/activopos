'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Bell, Check, MessageCircle, Minus, Plus, Ruler, ShoppingBag } from 'lucide-react'
import { CatalogSearchBar } from '@/components/catalog/CatalogSearch'
import { useCobroFlags } from '@/components/catalog/CobroFlags'
import { FinancingNote } from '@/components/catalog/FinancingNote'
import { AdaptiveGrid } from '@/components/ui/AdaptiveGrid'
import type { PublicFinancing } from '@/lib/financing'
import { hasSizeGuide } from '@/lib/size-guide'
import { availabilityWaUrl, questionWaUrl } from '@/lib/availability-message'
import { NAV, rutaListado } from '@/lib/catalog/nav'
import { lastListUrl } from '@/lib/catalog/useCatalogUrlState'
import { WEIGHT_STEP_CATALOGO_V2, fmtBs, fmtKg, fmtUsd, redondearKg } from '@/lib/catalog/v2'
import type { FichaProductoV2, NegocioV2, ProductoV2, TasaV2, VarianteV2 } from '@/types/catalogo-v2'
import { useCart } from '../CartContext'
import { SizeGuideModal } from '../SizeGuideModal'
import { MarcoV2, useMarcoV2 } from './MarcoV2'
import { TarjetaA } from './TarjetaA'
import { Galeria } from './Galeria'
import { type EnlacePie } from './Pie'
import { useEnlaceV2 } from './enlaces'
import styles from './catalogoV2.module.css'
import f from './ficha.module.css'
import { desplazamiento } from './hooks'

interface Props {
  negocio:      NegocioV2
  tasa:         TasaV2
  producto:     FichaProductoV2
  relacionados: ProductoV2[]
  financing:    PublicFinancing | null
  pie:          EnlacePie[]
  razonSocial:  string | null
}

const INICIO = NAV.find(l => l.id === 'inicio')!.ruta
const mayus = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * Ficha de producto del catálogo 360 (/p/[id]): galería, nombre, $ y Bs con el mismo peso, variantes como chips (agotadas
 * tachadas pero visibles), cantidad por unidad o kg (WEIGHT_STEP_CATALOGO_V2), descripción y relacionados con tarjeta A.
 * En teléfono la compra va en una barra fija abajo (precio + cantidad + "Agregar"); en computador, en la columna y con el
 * pedido en el panel lateral. Comparte carrito y "Pedido en 1 pantalla" con la portada y el listado (MarcoV2).
 */
export function FichaCliente({ negocio, tasa, producto, relacionados, financing, pie, razonSocial }: Props) {
  const router = useRouter()
  const href = useEnlaceV2()
  const [busqueda, setBusqueda] = useState('')
  const porPeso = useMemo(() => new Set([producto, ...relacionados].filter(x => x.porPeso).map(x => x.id)), [producto, relacionados])

  return (
    <MarcoV2
      negocio={negocio}
      tasa={tasa}
      pie={pie}
      razonSocial={razonSocial}
      porPeso={porPeso}
      barraPropia
      // La búsqueda vive en el listado: la lupa lo abre con la búsqueda a pantalla completa; en computador, Enter busca allí.
      onBuscar={() => router.push(`${href(rutaListado())}#buscar`)}
      barraBusqueda={(
        <div className={styles.barraBusqueda}>
          <CatalogSearchBar value={busqueda} onChange={setBusqueda} slug={negocio.slug}
            onEnter={e => { if (e.key === 'Enter' && busqueda.trim()) router.push(href(rutaListado({ buscar: busqueda }))) }} />
        </div>
      )}
    >
      <Contenido negocio={negocio} tasa={tasa} p={producto} relacionados={relacionados} financing={financing} />
    </MarcoV2>
  )
}

function Contenido({ negocio, tasa, p, relacionados, financing }: {
  negocio: NegocioV2; tasa: TasaV2; p: FichaProductoV2; relacionados: ProductoV2[]; financing: PublicFinancing | null
}) {
  const { bsSoloTotal } = useCobroFlags()
  const { cart, addToCart } = useCart()
  const { abrirPedido } = useMarcoV2()
  const href = useEnlaceV2()
  const router = useRouter()
  const variantesRef = useRef<HTMLDivElement>(null)

  const [selId, setSelId]       = useState<number | null>(null)
  const [dim1, setDim1]         = useState<string | null>(null)
  const [faltaVar, setFaltaVar] = useState(false)
  const [guia, setGuia]         = useState(false)
  const [agregado, setAgregado] = useState<string | null>(null)
  const [pageUrl, setPageUrl]   = useState('')
  useEffect(() => { setPageUrl(window.location.href) }, [])
  useEffect(() => {
    if (!agregado) return
    const t = setTimeout(() => setAgregado(null), 5000)
    return () => clearTimeout(t)
  }, [agregado])

  const paso = p.porPeso ? WEIGHT_STEP_CATALOGO_V2 : 1
  const [qty, setQty] = useState(paso)

  const vars = p.variantes
  const sel: VarianteV2 | null = vars.find(v => v.id === selId) ?? null
  // Combinadas (talla+color, combination_key "S-Azul"): la talla filtra los colores; la variante real se fija al elegir color.
  const combinadas = vars.length > 0 && vars.every(v => v.combinacion)
  const [dim1Nombre, dim2Nombre] = combinadas ? (vars[0].tipo.split('+').concat('Color')).slice(0, 2) : ['', '']
  const dim1Opciones = combinadas ? Array.from(new Set(vars.map(v => v.combinacion!.split('-')[0]))) : []
  const dim2Opciones = combinadas && dim1 !== null ? vars.filter(v => v.combinacion!.startsWith(`${dim1}-`)) : []
  const grupos = useMemo(() => {
    const m = new Map<string, VarianteV2[]>()
    for (const v of vars) m.set(v.tipo, [...(m.get(v.tipo) ?? []), v])
    return Array.from(m.entries())
  }, [vars])
  const guiaCategoria = !combinadas ? vars.find(v => v.grupo && hasSizeGuide(v.grupo))?.grupo ?? null : null

  const precio = p.precioUsd + (sel?.extraUsd ?? 0)
  const enCarrito = cart.find(i => i.product_id === p.id && i.variant_id === (sel?.id ?? undefined))?.qty ?? 0
  const tope = sel ? sel.tope : p.tope
  const libre = tope === null ? Infinity : redondearKg(tope - enCarrito)
  const puedeMas = redondearKg(qty + paso) <= libre
  const sinCupo = libre < paso
  const cant = (n: number): string => (p.porPeso ? fmtKg(n) : `${n} ${n === 1 ? 'unidad' : 'unidades'}`)

  // Si el cupo baja (otra pestaña, ya en el pedido), la cantidad elegida no lo supera.
  useEffect(() => { if (Number.isFinite(libre) && qty > libre && libre >= paso) setQty(redondearKg(Math.floor(libre / paso) * paso)) }, [libre, qty, paso])

  const agregar = (): void => {
    if (vars.length > 0 && !sel) {
      setFaltaVar(true)
      variantesRef.current?.scrollIntoView({ behavior: desplazamiento(), block: 'center' })
      return
    }
    if (sinCupo) return
    addToCart({
      product_id:    p.id,
      name:          p.nombre,
      qty,
      price_usd:     precio,
      image_url:     p.foto,
      by_weight:     p.porPeso || undefined,
      variant_id:    sel?.id,
      variant_label: sel ? `${mayus(sel.tipo)}: ${sel.combinacion ?? sel.valor}` : undefined,
    })
    setAgregado(`${cant(qty)}${sel ? ` · ${sel.combinacion ?? sel.valor}` : ''}`)
    setQty(paso)
  }

  const elegir = (v: VarianteV2): void => { if (v.agotada) return; setSelId(v.id); setFaltaVar(false); setQty(paso) }
  const volver = (e: React.MouseEvent<HTMLAnchorElement>): void => {
    const ultimo = lastListUrl(negocio.slug)
    if (ultimo && !e.ctrlKey && !e.metaKey) { e.preventDefault(); router.push(ultimo) }
  }

  const avisame = availabilityWaUrl(negocio.telefono, p.nombre, sel ? (sel.combinacion ?? sel.valor) : null, pageUrl, 'Hola, avísame cuando vuelva a haber')
  const consultar = availabilityWaUrl(negocio.telefono, p.nombre, null, pageUrl, 'Hola, quiero consultar')
  const dudas = questionWaUrl(negocio.telefono, p.nombre, pageUrl)
  const unidad = p.porPeso ? '/kg' : ''
  const conPrecio = p.precioUsd > 0 && p.estado !== 'consultar'

  const chip = (v: VarianteV2, etiqueta: string, grupo: string) => (
    <button key={v.id} type="button" disabled={v.agotada}
      className={`${f.chip} ${selId === v.id ? f.chipActivo : ''} ${v.agotada ? f.chipAgotado : ''}`}
      onClick={() => elegir(v)} aria-pressed={selId === v.id}
      aria-label={`${grupo}: ${etiqueta}${v.agotada ? ' — agotado' : ''}${v.extraUsd > 0 ? ` (+${fmtUsd(v.extraUsd)})` : ''}`}>
      {etiqueta}{v.extraUsd > 0 && <small className={f.chipExtra}>+{fmtUsd(v.extraUsd)}</small>}
    </button>
  )

  return (
    <div className={f.ficha}>
      <nav className={f.migas} aria-label="Ruta">
        <Link href={href(INICIO)} className={f.volver} onClick={volver}>
          <ArrowLeft size={18} aria-hidden="true" />Volver
        </Link>
        {p.categoria && (
          <>
            <span className={f.migaSep} aria-hidden="true">/</span>
            <Link href={href(rutaListado({ categoria: p.categoria }))} className={f.miga}>{p.categoria}</Link>
          </>
        )}
      </nav>

      <div className={f.cuerpo}>
        <Galeria fotos={p.fotos} nombre={p.nombre} />

        <div className={f.info}>
          {p.subcategoria && <p className={f.sub}>{p.subcategoria}</p>}
          <h1 className={f.nombre}>{p.nombre}</h1>

          {conPrecio ? (
            <p className={f.precio} data-testid="ficha-precio">
              <span>{fmtUsd(precio)}{unidad}</span>
              {!bsSoloTotal && <span>{fmtBs(precio, tasa.valor)}{unidad}</span>}
            </p>
          ) : (
            <p className={f.precioNota}>Precio a consultar</p>
          )}
          {conPrecio && (
            <p className={f.tasa}>Tasa BCV {tasa.valor.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · {tasa.fecha}</p>
          )}
          <FinancingNote financing={financing} />

          {vars.length > 0 && p.estado === 'disponible' && (
            <div ref={variantesRef} className={f.variantes}>
              {combinadas ? (
                <>
                  <div className={f.grupo} role="group" aria-label={mayus(dim1Nombre)}>
                    <span className={f.grupoNombre}>{mayus(dim1Nombre)}</span>
                    <div className={f.chips}>
                      {dim1Opciones.map(o => {
                        const todas = vars.filter(v => v.combinacion!.startsWith(`${o}-`))
                        const agotada = todas.every(v => v.agotada)
                        return (
                          <button key={o} type="button" disabled={agotada}
                            className={`${f.chip} ${dim1 === o ? f.chipActivo : ''} ${agotada ? f.chipAgotado : ''}`}
                            onClick={() => { setDim1(o); setSelId(null); setFaltaVar(false) }} aria-pressed={dim1 === o}
                            aria-label={`${mayus(dim1Nombre)}: ${o}${agotada ? ' — agotado' : ''}`}>{o}</button>
                        )
                      })}
                    </div>
                  </div>
                  {dim1 !== null && (
                    <div className={f.grupo} role="group" aria-label={mayus(dim2Nombre)}>
                      <span className={f.grupoNombre}>{mayus(dim2Nombre)}</span>
                      <div className={f.chips}>{dim2Opciones.map(v => chip(v, v.combinacion!.slice(dim1.length + 1), mayus(dim2Nombre)))}</div>
                    </div>
                  )}
                </>
              ) : grupos.map(([tipo, opciones]) => (
                <div key={tipo} className={f.grupo} role="group" aria-label={mayus(tipo)}>
                  <span className={f.grupoNombre}>{mayus(tipo)}{sel && sel.tipo === tipo ? `: ${sel.valor}` : ''}</span>
                  <div className={f.chips}>{opciones.map(v => chip(v, v.valor, mayus(tipo)))}</div>
                </div>
              ))}
              {faltaVar && <p className={f.falta} role="alert">Elige {combinadas ? `${dim1 === null ? dim1Nombre : dim2Nombre}` : grupos[0]?.[0] ?? 'una opción'} para agregar.</p>}
              {guiaCategoria && (
                <button type="button" className={f.guia} onClick={() => setGuia(true)}>
                  <Ruler size={16} aria-hidden="true" />Ver guía de tallas
                </button>
              )}
            </div>
          )}

          {p.pocas && p.estado === 'disponible' && <p className={f.pocas}>Quedan pocas</p>}

          {/* Compra: barra fija abajo en teléfono (patrón Tenda); en la columna desde 1024 px. Un solo bloque, una sola fuente. */}
          <div className={f.compra} data-testid="ficha-compra">
            {agregado && (
              <p className={f.agregado} role="status" data-testid="ficha-agregado">
                <Check size={16} aria-hidden="true" />Agregado: {agregado}
                <button type="button" className={f.verPedido} onClick={abrirPedido}>Ver pedido</button>
              </p>
            )}
            {p.estado === 'descontinuado' ? (
              <p className={f.nota}>Este producto ya no está disponible.</p>
            ) : p.estado === 'agotado' ? (
              <div className={f.agotado}>
                <span className={f.agotadoTexto}>Agotado hoy</span>
                {avisame && (
                  <a className={f.avisame} href={avisame} target="_blank" rel="noopener noreferrer">
                    <Bell size={18} aria-hidden="true" />Avísame cuando vuelva
                  </a>
                )}
              </div>
            ) : p.estado === 'consultar' ? (
              consultar ? (
                <a className={f.consultar} href={consultar} target="_blank" rel="noopener noreferrer">
                  <MessageCircle size={18} aria-hidden="true" />Consultar por WhatsApp
                </a>
              ) : <p className={f.nota}>Consulta el precio en el negocio.</p>
            ) : (
              <div className={f.fila}>
                <div className={f.paso} role="group" aria-label="Cantidad">
                  <button type="button" className={f.pasoBtn} disabled={qty <= paso}
                    onClick={() => setQty(q => Math.max(paso, redondearKg(q - paso)))}
                    aria-label={`Quitar ${p.porPeso ? fmtKg(paso) : 'uno'}`}>
                    <Minus size={18} strokeWidth={2.5} aria-hidden="true" />
                  </button>
                  <output className={f.pasoNum} aria-live="polite" data-testid="ficha-qty">{p.porPeso ? fmtKg(qty) : qty}</output>
                  <button type="button" className={f.pasoBtn} disabled={!puedeMas}
                    onClick={() => setQty(q => redondearKg(q + paso))}
                    aria-label={`Sumar ${p.porPeso ? fmtKg(paso) : 'uno'}`}>
                    <Plus size={18} strokeWidth={2.5} aria-hidden="true" />
                  </button>
                </div>
                <button type="button" className={f.agregar} onClick={agregar} disabled={sinCupo}>
                  <ShoppingBag size={18} aria-hidden="true" />
                  <span className={f.agregarTexto}>{sinCupo ? 'Ya está todo en tu pedido' : 'Agregar'}</span>
                  {!sinCupo && (
                    <span className={f.agregarMonto}>
                      <span>{fmtUsd(precio * qty)}</span>
                      <span>{fmtBs(precio * qty, tasa.valor)}</span>
                    </span>
                  )}
                </button>
              </div>
            )}
          </div>

          {dudas && p.estado !== 'consultar' && (
            <a className={f.dudas} href={dudas} target="_blank" rel="noopener noreferrer">
              <MessageCircle size={16} aria-hidden="true" />¿Dudas? Escríbenos por WhatsApp
            </a>
          )}

          {p.descripcion && (
            <section className={f.descripcion} aria-labelledby="ficha-desc">
              <h2 id="ficha-desc" className={f.subtitulo}>Descripción</h2>
              <p className={f.texto}>{p.descripcion}</p>
            </section>
          )}
        </div>
      </div>

      {relacionados.length > 0 && (
        <section className={styles.seccion} aria-labelledby="ficha-rel">
          <div className={f.relCabeza}>
            <h2 id="ficha-rel" className={styles.seccionTitulo}>Productos relacionados</h2>
            <Link href={href(rutaListado({ categoria: p.categoria }))} className={f.verTodos}>Ver todos</Link>
          </div>
          <AdaptiveGrid max={{ mobile: 2, tablet: 4, desktop: 4 }} className={styles.gridTarjetas}>
            {relacionados.map(r => (
              <TarjetaA key={r.id} producto={r} tasa={tasa.valor} telefono={negocio.telefono} bsSoloTotal={bsSoloTotal} />
            ))}
          </AdaptiveGrid>
        </section>
      )}

      {guiaCategoria && <SizeGuideModal open={guia} category={guiaCategoria} onClose={() => setGuia(false)} />}
    </div>
  )
}
