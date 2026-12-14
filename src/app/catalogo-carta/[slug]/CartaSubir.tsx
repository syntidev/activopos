'use client'

import { useEffect, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import styles from './carta.module.css'

/** Distancia (en pantallas) a partir de la cual aparece "Volver arriba": la carta pasa de 7.000 px de alto. */
const PANTALLAS_PARA_MOSTRAR = 1.5

/** Botón flotante "Volver arriba": aparece solo al SUBIR (intención de volver) tras pasar pantalla y media; mientras se baja no tapa los "Agregar". */
export function CartaSubir() {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    let previo = window.scrollY
    const onScroll = (): void => {
      const y = window.scrollY
      if (y <= window.innerHeight * PANTALLAS_PARA_MOSTRAR) setVisible(false)
      else if (y < previo - 4) setVisible(true)
      else if (y > previo + 4) setVisible(false)
      previo = y
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  const subir = (): void => window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  return (
    <button type="button" className={styles.subir} data-visible={visible} onClick={subir} aria-label="Volver arriba" tabIndex={visible ? 0 : -1} aria-hidden={!visible} data-testid="carta-subir">
      <ArrowUp size={20} aria-hidden="true" />
    </button>
  )
}
