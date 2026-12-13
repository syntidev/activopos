'use client'

import { useEffect } from 'react'
import styles from './landing.module.css'

/** Clave de "ya vio la revelación". El script en línea (abajo) la lee ANTES de pintar para no mostrar un destello al que ya la vio. */
const CLAVE = 'v200:revelado'
const MARCA = 'data-v200'
const SCRIPT_PREVIO = `try{if(localStorage.getItem('${CLAVE}')||matchMedia('(prefers-reduced-motion: reduce)').matches)document.documentElement.setAttribute('${MARCA}','visto')}catch(e){}`

/** `ocultar`: false = solo la cuenta como vista (la animación sigue); true = la salta. */
const marcarVisto = (ocultar = true): void => {
  if (ocultar) document.documentElement.setAttribute(MARCA, 'visto')
  try { localStorage.setItem(CLAVE, '1') } catch { /* modo privado: la verá otra vez, no pasa nada */ }
}

/**
 * Revelación: la primera visita tras quitar la antesala ve el telón abriéndose hacia la landing (~1,2 s, solo CSS).
 * Un toque la salta. Se cuenta como vista apenas arranca, así recargar a mitad no la repite.
 */
export default function Revelacion() {
  useEffect(() => {
    if (document.documentElement.getAttribute(MARCA) !== 'visto') marcarVisto(false)
  }, [])
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: SCRIPT_PREVIO }} />
      <div className={styles.revelacion} onClick={() => marcarVisto()} aria-hidden="true" data-testid="revelacion">
        <div className={`${styles.mitad} ${styles.mitadIzq}`} />
        <div className={`${styles.mitad} ${styles.mitadDer}`} />
        <span className={styles.revelacionLogo}>200K</span>
      </div>
    </>
  )
}
