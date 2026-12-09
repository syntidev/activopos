'use client'

import Link from 'next/link'
import { useCatalogHref } from '@/components/catalog/CatalogLinks'
import type { Deporte } from '@/lib/catalog-deportes'
import { track } from '@/lib/pulso-client'
import type { DeporteFoto } from '@/types/deportes'
import { Riel } from './Riel'
import { SectionHeader } from './SectionHeader'
import styles from './DeportesVitrina.module.css'

interface Props {
  slug:     string
  deportes: Deporte[]
  /** Productos visibles por slug de deporte. */
  counts:   Map<string, number>
  fotos:    Record<string, DeporteFoto>
}

// Ancho real de la tarjeta por tramo: 2,4 en teléfono, 3,4 en tableta, 4 en escritorio.
const SIZES = '(min-width: 1024px) 25vw, (min-width: 768px) 28vw, 40vw'

export function DeportesVitrina({ slug, deportes, counts, fotos }: Props) {
  const href = useCatalogHref(slug)
  return (
    <section className={styles.seccion} aria-label="¿Qué practicas?">
      <SectionHeader title="¿Qué practicas?" />
      <Riel nombre="deportes" className={styles.pista}>
        {deportes.map(d => {
          const foto = fotos[d.slug]
          const total = counts.get(d.slug) ?? 0
          return (
            <Link
              key={d.slug}
              href={href(`/productos?deporte=${d.slug}`)}
              className={styles.tarjeta}
              onClick={() => track({ type: 'deporte_select', deporte: d.slug })}
            >
              {foto && (
                <img src={foto.src} srcSet={foto.srcSet} sizes={SIZES} alt="" loading="lazy" decoding="async" className={styles.foto} />
              )}
              <span className={styles.pie}>
                <span className={styles.nombre}>{d.label}</span>
                <span className={styles.cuenta}>{total === 1 ? '1 producto' : `${total} productos`}</span>
              </span>
            </Link>
          )
        })}
      </Riel>
    </section>
  )
}
