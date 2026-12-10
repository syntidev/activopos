'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Tag } from 'lucide-react'
import { AdaptiveGrid } from '@/components/ui/AdaptiveGrid'
import { SectionHeader } from './SectionHeader'
import type { CatalogBrand } from './CatalogoGrid'
import styles from './catalogo.module.css'

/** Con más marcas que esto aparece el buscador. */
const MARCAS_CON_BUSCADOR = 12

export interface MarcaConTotal extends CatalogBrand { total: number; href: string }

const plano = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Página Marcas: las que tienen productos, de más a menos. Cada logo abre la Tienda filtrada por esa marca. */
export function MarcasLista({ marcas }: { marcas: MarcaConTotal[] }) {
  const [busca, setBusca] = useState('')
  const lista = marcas.filter(m => plano(m.name).includes(plano(busca.trim())))
  return (
    <main className={styles.marcasPagina}>
      <SectionHeader title="Marcas" icon={Tag} nivel="h1" />
      {marcas.length > MARCAS_CON_BUSCADOR && (
        <input type="search" className={styles.marcasBuscar} value={busca} onChange={e => setBusca(e.target.value)}
          placeholder="Buscar marca" aria-label="Buscar marca" />
      )}
      {lista.length === 0 ? (
        <p className={styles.marcasVacio} role="status">{marcas.length === 0 ? 'Todavía no hay marcas con productos.' : `Ninguna marca coincide con “${busca.trim()}”.`}</p>
      ) : (
        <AdaptiveGrid max={{ mobile: 3, tablet: 4, desktop: 6 }}>
          {lista.map(m => (
            <Link key={m.id} href={m.href} className={styles.brandCard}>
              <span className={styles.brandCardMedia}>
                {m.image_url ? (
                  <img src={m.image_url} alt="" loading="lazy" decoding="async" className={styles.brandCardImg} />
                ) : (
                  <>
                    <span className={styles.constellationDark} aria-hidden="true" />
                    <span className={styles.brandCardInitial}>{m.name.charAt(0)}</span>
                  </>
                )}
              </span>
              <span className={styles.brandCardName}>{m.name}</span>
              <span className={styles.marcasTotal}>{m.total} {m.total === 1 ? 'producto' : 'productos'}</span>
            </Link>
          ))}
        </AdaptiveGrid>
      )}
    </main>
  )
}
