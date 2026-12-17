'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion, useReducedMotion } from 'framer-motion'
import { ArrowLeft, TabletSmartphone } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import type { OpinionTokenRespuesta } from '@/types/opinion'
import { OpinionForm } from './OpinionForm'
import s from './PasaTableta.module.css'

/** Sin toques en este tiempo, la tableta vuelve sola a la cuenta (el cliente se fue sin opinar). */
export const TABLETA_INACTIVA_MS = 60_000
/** Tras enviar, se ve el "¡Gracias!" un momento y vuelve sola. */
const GRACIAS_MS = 4_000

/**
 * "Pásale la tableta al cliente": pantalla completa con la opinión de 1 toque de una venta YA cobrada (Modo Caja,
 * panel de éxito del cobro y /mesero). Nunca bloquea el cobro: se abre a pedido y se cierra sola (enviada o 60 s quieta).
 * Siempre clara: la ve el cliente, no el equipo.
 */
export function PasaTableta({ datos, onCerrar }: { datos: OpinionTokenRespuesta; onCerrar: () => void }) {
  const reducir = useReducedMotion()
  const [montado, setMontado] = useState(false)
  const reloj = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cerrar = useRef(onCerrar)
  cerrar.current = onCerrar

  const programar = useCallback((ms: number): void => {
    if (reloj.current) clearTimeout(reloj.current)
    reloj.current = setTimeout(() => cerrar.current(), ms)
  }, [])

  useEffect(() => {
    setMontado(true)
    programar(TABLETA_INACTIVA_MS)
    return () => { if (reloj.current) clearTimeout(reloj.current) }
  }, [programar])

  if (!montado) return null
  return createPortal(
    <motion.div
      className={s.capa}
      data-theme="light"
      role="dialog"
      aria-modal="true"
      aria-label="Opinión del cliente"
      data-testid="pasa-tableta"
      initial={reducir ? { opacity: 0 } : { opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducir ? 0 : 0.32, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className={s.barra}>
        <span className={s.aviso}><TabletSmartphone size={18} aria-hidden="true" />Pásale la tableta al cliente</span>
        <Button variant="ghost" size="sm" leftIcon={<ArrowLeft size={16} aria-hidden="true" />} onClick={onCerrar} data-testid="pasa-tableta-volver">
          Volver
        </Button>
      </div>
      <div className={s.cuerpo}>
        <OpinionForm
          token={datos.token}
          publica={datos.publica}
          modo="tableta"
          onActividad={() => programar(TABLETA_INACTIVA_MS)}
          onEnviada={() => programar(GRACIAS_MS)}
        />
      </div>
    </motion.div>,
    document.body,
  )
}

/** Pide el token de una venta cobrada (sale) o de la cuenta recién cobrada (draft). null = no aplica (ajuste apagado, ya opinó…). */
export async function pedirTokenOpinion(q: { sale: number } | { draft: number }): Promise<OpinionTokenRespuesta | null> {
  const qs = 'sale' in q ? `sale=${q.sale}` : `draft=${q.draft}`
  try {
    const res = await fetch(`/api/opinion/token?${qs}`, { cache: 'no-store', credentials: 'same-origin' })
    if (!res.ok) return null
    return await res.json() as OpinionTokenRespuesta
  } catch {
    return null
  }
}
