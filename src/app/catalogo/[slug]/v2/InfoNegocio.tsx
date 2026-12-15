'use client'

import { useEffect, useRef } from 'react'
import { AtSign, MessageCircle, Phone, Share2, X } from 'lucide-react'
import { normalizePhone } from '@/lib/utils'
import type { NegocioV2 } from '@/types/catalogo-v2'
import styles from './catalogoV2.module.css'

/** Panel de información del negocio: solo datos configurados (contacto, horario, formas de pago). */
export function InfoNegocio({ negocio, onCerrar }: { negocio: NegocioV2; onCerrar: () => void }) {
  const cerrar = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onCerrar() }
    document.addEventListener('keydown', onKey)
    cerrar.current?.focus()
    return () => document.removeEventListener('keydown', onKey)
  }, [onCerrar])

  const ig = negocio.instagram?.replace('@', '') ?? null
  return (
    <div className={styles.velo} onClick={onCerrar}>
      <div className={styles.info} role="dialog" aria-modal="true" aria-label="Información del negocio" onClick={e => e.stopPropagation()}>
        <div className={styles.infoCabeza}>
          <h2 className={styles.infoTitulo}>{negocio.nombre}</h2>
          <button ref={cerrar} type="button" className={styles.icono} onClick={onCerrar} aria-label="Cerrar información">
            <X size={22} aria-hidden="true" />
          </button>
        </div>
        {negocio.descripcion && <p className={styles.infoTexto}>{negocio.descripcion}</p>}
        {negocio.zona && <p className={styles.infoTexto}>{negocio.zona}</p>}
        {(negocio.telefono || ig) && (
          <div className={styles.infoAcciones}>
            {negocio.telefono && (
              <a className={styles.infoBtn} href={`https://wa.me/${normalizePhone(negocio.telefono)}`} target="_blank" rel="noopener noreferrer">
                <MessageCircle size={18} aria-hidden="true" />WhatsApp
              </a>
            )}
            {negocio.telefono && (
              <a className={styles.infoBtn} href={`tel:+${normalizePhone(negocio.telefono)}`}>
                <Phone size={18} aria-hidden="true" />Llamar
              </a>
            )}
            {ig && (
              <a className={styles.infoBtn} href={`https://instagram.com/${ig}`} target="_blank" rel="noopener noreferrer">
                <AtSign size={18} aria-hidden="true" />Instagram
              </a>
            )}
          </div>
        )}
        {negocio.horarioTexto && (
          <>
            <h3 className={styles.infoSub}>Horario</h3>
            <p className={styles.infoTexto}>{negocio.horarioTexto}</p>
          </>
        )}
        {negocio.metodosPago.length > 0 && (
          <>
            <h3 className={styles.infoSub}>Formas de pago</h3>
            <p className={styles.infoTexto}>{negocio.metodosPago.join(' · ')}</p>
          </>
        )}
        <button
          type="button"
          className={styles.infoBtn}
          onClick={() => { navigator.share?.({ title: negocio.nombre, url: window.location.href }).catch(() => {}) }}
        >
          <Share2 size={18} aria-hidden="true" />Compartir catálogo
        </button>
      </div>
    </div>
  )
}
