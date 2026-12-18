'use client'

import { useEffect, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { X } from 'lucide-react'
import type { AnnouncementPopupConfig } from '@/lib/landing-sections'
import { useStoredHref } from '@/components/catalog/CatalogLinks'
import { ImgWithFallback } from './ImgWithFallback'
import styles from './catalogo.module.css'

interface Props {
  config:     AnnouncementPopupConfig
  businessId: number
  sectionId:  number
}

/** Huella del anuncio: si el dueño cambia imagen, encabezado o botón, es un anuncio nuevo y vuelve a salir. */
export function huellaAnuncio(c: AnnouncementPopupConfig): string {
  const texto = [c.image_url, c.heading, c.cta_text ?? '', c.cta_link ?? ''].join('|')
  let h = 5381
  for (let i = 0; i < texto.length; i++) h = ((h << 5) + h + texto.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

// Una sola vez por navegador Y por versión del anuncio: localStorage por tenant+sección guarda la huella del
// anuncio que el visitante cerró (X/backdrop/CTA). Un anuncio con otra imagen o texto tiene otra huella y sale de nuevo.
export function AnnouncementPopup({ config, businessId, sectionId }: Props) {
  const [open, setOpen]   = useState(false)
  const reducedMotion     = useReducedMotion()
  const stored            = useStoredHref()
  const storageKey        = `popup_seen_${businessId}_${sectionId}`
  const huella            = huellaAnuncio(config)

  useEffect(() => {
    let alreadySeen = false
    try { alreadySeen = localStorage.getItem(storageKey) === huella } catch { /* private mode / storage bloqueado */ }
    if (alreadySeen) return
    const timer = setTimeout(() => setOpen(true), config.delay_ms)
    return () => clearTimeout(timer)
  }, [storageKey, huella, config.delay_ms])

  const dismiss = () => {
    setOpen(false)
    try { localStorage.setItem(storageKey, huella) } catch { /* ignore */ }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className={styles.popupBackdrop}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.25, ease: 'easeOut' }}
          onClick={dismiss}
        >
          <motion.div
            className={styles.popupModal}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
            transition={{ duration: reducedMotion ? 0 : 0.25, ease: 'easeOut' }}
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={config.heading || 'Anuncio'}
          >
            <button
              type="button"
              className={styles.popupClose}
              onClick={dismiss}
              aria-label="Cerrar"
            >
              <X size={18} aria-hidden="true" />
            </button>

            <ImgWithFallback
              src={config.image_url}
              className={styles.popupImg}
              fallback={<div className={styles.popupImgPlaceholder} aria-hidden="true" />}
            />

            <div className={styles.popupBody}>
              {config.heading && <h2 className={styles.popupHeading}>{config.heading}</h2>}
              {config.cta_text && config.cta_link && (
                <a
                  href={config.cta_link}
                  className={styles.popupCta}
                  onClick={dismiss}
                >
                  {config.cta_text}
                </a>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
