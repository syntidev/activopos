'use client'

import { ImageOff, MessageCircle, Search } from 'lucide-react'
import { clip } from '@/lib/catalog/useCatalogUrlState'
import { useCobroFlags } from './CobroFlags'
import { whatsappUrl } from '@/lib/whatsapp-message'
import styles from './SinResultados.module.css'

export interface CategoriaTarjeta { name: string; count: number; image: string | null; href: string }
export interface ParecidoTarjeta {
  id: number; name: string; href: string; image: string | null
  priceUsd: number; priceBs: number | null; divisaUsd?: number | null
  /** "Solo consulta": sin precio, con "Consultar". */
  consultar: boolean
  /** Un solo atributo (deporte o subcategoría). */
  atributo: string | null
}

const bs = (n: number): string => `Bs. ${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Tarjeta-mensaje de la búsqueda: "No tenemos «x»" o, si la API corrigió, "Mostrando resultados para …" + "Buscar exactamente". */
export function MensajeBusqueda({ query, correccion }: { query: string; correccion?: { de: string; a: string; onExacto: () => void } | null }) {
  if (correccion) {
    return (
      <div className={styles.mensaje} data-testid="search-corrected">
        <span className={styles.lupa}><Search size={20} aria-hidden="true" /></span>
        <p className={styles.mensajeTexto}>
          Mostrando resultados para <b>{correccion.a}</b>
          <button type="button" className={styles.exacto} onClick={correccion.onExacto}>Buscar exactamente «{correccion.de}»</button>
        </p>
      </div>
    )
  }
  const q = clip(query.trim())
  return (
    <div className={styles.mensaje}>
      <span className={styles.lupa}><Search size={20} aria-hidden="true" /></span>
      <p className={styles.mensajeTexto}>
        <b>{q ? `No tenemos «${q}».` : 'No encontramos productos con esos filtros.'}</b>
        <span>Mira estas opciones:</span>
      </p>
    </div>
  )
}

/** Estado "sin resultados": mensaje, Categorías (tarjetas), Parecidos (carrusel) y WhatsApp. Nunca vacío ni chips sueltos. */
export function SinResultados({ query, categorias, parecidos, phone, onCategoria }: {
  query: string; categorias: CategoriaTarjeta[]; parecidos: ParecidoTarjeta[]; phone: string | null; onCategoria: (name: string) => void
}) {
  const { bsSoloTotal } = useCobroFlags()
  const q = clip(query.trim())
  const wa = whatsappUrl(phone, q ? `Hola, busqué "${q}" en su catálogo y no lo encontré. ¿Lo tienen?` : 'Hola, no encontré lo que busco en su catálogo. ¿Me ayudan?')
  return (
    <div className={styles.root} data-testid="catalog-no-results">
      <MensajeBusqueda query={query} />
      {categorias.length > 0 && (
        <section aria-label="Categorías">
          <h3 className={styles.titulo}>Categorías</h3>
          <ul className={styles.cats}>
            {categorias.slice(0, 4).map(c => (
              <li key={c.name}>
                <a className={styles.cat} href={c.href} onClick={e => { e.preventDefault(); onCategoria(c.name) }}>
                  <span className={styles.catTexto}><b>{c.name}</b><small>{c.count} {c.count === 1 ? 'producto' : 'productos'}</small></span>
                  {c.image ? <img className={styles.catImg} src={c.image} alt="" width={56} height={56} loading="lazy" /> : <span className={styles.catImg} aria-hidden="true"><ImageOff size={20} /></span>}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {parecidos.length > 0 && (
        <section aria-label="Parecidos" data-testid="search-suggested">
          <h3 className={styles.titulo}>Parecidos</h3>
          <ul className={styles.riel}>
            {parecidos.slice(0, 6).map(p => {
              const usd = p.divisaUsd && p.divisaUsd > 0 ? p.divisaUsd : p.priceUsd
              return (
                <li key={p.id} className={styles.par}>
                  <a href={p.href} className={styles.parLink} data-catalog-card>
                    {p.image ? <img className={styles.parImg} src={p.image} alt="" width={140} height={140} loading="lazy" /> : <span className={styles.parImg} aria-hidden="true"><ImageOff size={28} /></span>}
                    <span className={styles.parNombre}>{p.name}</span>
                    {p.consultar || usd <= 0 ? <b className={styles.parPrecio}>Consultar</b> : (
                      <>
                        <b className={styles.parPrecio}>${usd.toFixed(2)}</b>
                        {!bsSoloTotal && p.priceBs !== null && p.priceBs > 0 && <small className={styles.parBs}>{bs(p.priceBs)}</small>}
                      </>
                    )}
                    {p.atributo && <span className={styles.parAtributo}>{p.atributo}</span>}
                  </a>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {wa && (
        <a className={styles.wa} href={wa} target="_blank" rel="noopener noreferrer">
          <MessageCircle size={18} aria-hidden="true" /><span>Pregúntanos por WhatsApp</span>
        </a>
      )}
    </div>
  )
}
