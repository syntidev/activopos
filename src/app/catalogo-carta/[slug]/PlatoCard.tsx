'use client'

import { useCatalogHref } from '@/components/catalog/CatalogLinks'
import { useState } from 'react'
import Link from 'next/link'
import { Check, Info, Plus } from 'lucide-react'
import { PrecioDual } from '@/app/catalogo-premium/[slug]/PrecioDual'
import { useCobroFlags } from '@/components/catalog/CobroFlags'
import { CARTA_TAG_LABEL } from '@/lib/carta/vocab'
import { CartaFoto } from './CartaFoto'
import { useAddDish } from './useAddDish'
import { allergenText, cx, fmtUsd, TAG_CLASS } from './util'
import styles from './carta.module.css'
import type { CartaDish } from '@/types/carta'

interface PlatoCardProps {
  dish: CartaDish
  slug: string
  /** Las primeras tarjetas de la pantalla cargan la foto sin lazy. */
  priority?: boolean
}

/**
 * Fila de plato (ley D, .doc/SISTEMA_Diseno_Carta.md): miniatura cuadrada a la izquierda si hay foto; sin foto, fila de texto
 * (nunca cuadro vacío). Nombre · puntos · precio en una línea; descripción debajo; botón + a la derecha.
 * Con tamaños es UNA fila ("Desde $X"); con 'usd_total_bs' además lista las variantes (DOBLE · $12.00).
 */
export function PlatoCard({ dish, slug, priority = false }: PlatoCardProps) {
  const { quickAdd } = useAddDish(slug)
  const { bsSoloTotal } = useCobroFlags()
  const [ok, setOk] = useState(false)
  const href = useCatalogHref(slug, 'carta')(`/p/${dish.id}`)
  const conTamanos = dish.sizes.length > 0
  const agotado = dish.soldOutToday || dish.outOfStock
  // Variantes en filas solo cuando cada precio va en $ (el Bs va en el total); con 'both' se mantiene "Desde $X + Bs".
  const variantes = conTamanos && bsSoloTotal

  const onAdd = (): void => {
    if (quickAdd(dish)) {
      setOk(true)
      setTimeout(() => setOk(false), 1100)
    }
  }

  return (
    <article className={cx(styles.dish, !dish.image && styles.typo, agotado && styles.sold)} data-testid="carta-plato" data-dish-id={dish.id} data-sin-foto={dish.image ? undefined : 'true'}>
      {dish.image ? (
        <Link href={href} className={styles.photo} aria-label={'Ver ' + dish.name} data-testid="carta-plato-foto" data-catalog-card>
          <CartaFoto src={dish.image} alt={dish.name} sizes="(min-width: 1024px) 132px, 96px" priority={priority} />
          {agotado && <span className={styles.agot} data-testid="carta-agotado-hoy">{dish.soldOutToday ? 'Agotado hoy' : 'Agotado'}</span>}
        </Link>
      ) : (
        // Sin foto: fila de texto, sin recuadro ni ícono. Este enlace es la capa tocable invisible de toda la fila
        // (duplica al del nombre, por eso queda fuera del orden de tabulación y del árbol de accesibilidad).
        <Link href={href} className={styles.photoVacia} tabIndex={-1} aria-hidden="true" data-testid="carta-plato-foto-vacia" data-catalog-card />
      )}
      <div className={styles.info}>
        {!dish.image && agotado && <span className={styles.agot} data-testid="carta-agotado-hoy">{dish.soldOutToday ? 'Agotado hoy' : 'Agotado'}</span>}
        <div className={styles.cabeza}>
          <h3 className={styles.nombre}><Link href={href} data-testid="carta-plato-nombre" data-catalog-card>{dish.name}</Link></h3>
          <span className={styles.puntos} aria-hidden="true" />
          <div className={styles.precio}>
            <PrecioDual variant="carta" priceUsd={dish.priceUsd} priceBs={dish.priceBs} divisaUsd={dish.divisaUsd} desde={conTamanos}
              testids={{ usd: 'carta-plato-precio-usd', bs: 'carta-plato-precio-bs' }} />
          </div>
        </div>
        {dish.description && <p className={styles.desc}>{dish.description}</p>}
        {variantes ? (
          <ul className={styles.variantes} data-testid="carta-plato-variantes">
            {dish.sizes.map(s => (
              <li key={s.id} className={styles.variante}><span>{s.label}</span><i className={styles.puntos} aria-hidden="true" /><b>{fmtUsd(s.priceUsd)}</b></li>
            ))}
          </ul>
        ) : conTamanos && <span className={styles.nTam}>{dish.sizes.length} tamaños</span>}
        {dish.tags.length > 0 && (
          <div className={styles.tags}>
            {dish.tags.map(t => <span key={t} className={cx(styles.tag, styles[TAG_CLASS[t]])} data-testid="carta-etiqueta" data-etiqueta={t}>{CARTA_TAG_LABEL[t]}</span>)}
          </div>
        )}
        {dish.allergens.length > 0 && (
          <p className={styles.alerg} data-testid="carta-alergenos"><Info size={13} aria-hidden="true" />Contiene {allergenText(dish.allergens)}</p>
        )}
      </div>
      {agotado ? null : dish.onRequest ? null : (
        <button type="button" className={cx(styles.add, ok && styles.addOk)} onClick={onAdd} data-testid="carta-plato-agregar" aria-label={'Agregar ' + dish.name}>
          {ok ? <Check size={20} strokeWidth={3} aria-hidden="true" className={styles.addIco} /> : <Plus size={22} strokeWidth={3} aria-hidden="true" className={styles.addIco} />}
          <span className={styles.addTxt}>{ok ? 'Agregado' : 'Agregar'}</span>
        </button>
      )}
    </article>
  )
}
