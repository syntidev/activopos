'use client'

import { motion } from 'framer-motion'
import { Star } from 'lucide-react'
import { Badge } from '@/components/ui'
import type { ProductForPOS } from '@/lib/pos'
import type { PriceMode } from '@/lib/pricing'
import { cardPrice, NO_DIVISA_LABEL, NO_DIVISA_TITLE } from '@/lib/pos-products'
import styles from './ProductCard.module.css'

interface ProductCardProps {
  product: ProductForPOS
  rate: number
  /** Modo de precio del ticket activo: la tarjeta muestra el precio de ESE modo. */
  mode: PriceMode
  onAdd: (p: ProductForPOS) => void
  /** Fijado en la pestaña Favoritos del POS: muestra una estrella junto al nombre. */
  fijado?: boolean
}

export function ProductCard({ product, rate, mode, onAdd, fijado = false }: ProductCardProps) {
  const { price, source } = cardPrice(product, mode)

  const stock = product.stock?.net_qty ?? 0
  const isService = product.sale_mode === 'service'
  const outOfStock = !isService && stock <= 0
  const stockVariant = isService ? 'success' : stock <= 0 ? 'danger' : stock <= 5 ? 'warning' : 'success'
  const stockLabel = isService ? 'Disponible' : stock <= 0 ? 'Sin stock' : stock <= 5 ? `${stock} quedan` : `${stock}`

  const initial = product.name.charAt(0).toUpperCase()
  const unitSuffix = product.sale_mode === 'weight' ? '/kg' : `/${product.base_unit_label}`

  return (
    <motion.button
      className={styles.card}
      onClick={() => onAdd(product)}
      whileTap={{ scale: 0.97 }}
      transition={{ duration: 0.1 }}
      aria-label={`Agregar ${product.name}`}
      data-testid="product-card"
      type="button"
      disabled={outOfStock}
    >
      <div className={styles.imageArea}>
        {product.image_path ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={product.image_path} alt={product.name} className={styles.image} />
        ) : (
          <div className={styles.placeholder} aria-hidden="true">{initial}</div>
        )}
        <div className={styles.stockBadge}>
          <Badge variant={stockVariant} size="sm">{stockLabel}</Badge>
        </div>
      </div>
      <div className={styles.info}>
        <span className={styles.name}>
          {fijado && <Star size={12} className={styles.favorito} aria-label="Favorito" />}
          {product.name}
        </span>
        <span className={styles.unit}>{product.base_unit_label}</span>
        <div className={styles.prices}>
          <span className={styles.priceUsd}>
            ${price.toFixed(2)}<span className={styles.priceUnit}>{unitSuffix}</span>
          </span>
          <span className={styles.priceBs}>
            Bs.&nbsp;{(price * rate).toFixed(2)}
          </span>
          {source === 'fallback_bcv' && <span className={styles.fallbackNote} title={NO_DIVISA_TITLE}>{NO_DIVISA_LABEL}</span>}
        </div>
      </div>
    </motion.button>
  )
}
