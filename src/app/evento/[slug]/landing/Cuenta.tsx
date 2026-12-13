'use client'

import { useEffect, useState } from 'react'
import styles from './landing.module.css'

const MINUTO_MS = 60_000
const UNIDADES = [['días', 86_400], ['horas', 3_600], ['min', 60]] as const

interface Props {
  /** Instante del evento en ms (00:00 hora de Venezuela). */
  objetivo: number
  /** Hora del servidor al pintar: la cuenta sale con números desde el primer byte y sin desajuste al hidratar. */
  ahora: number
}

/** Cuenta regresiva en días, horas y minutos. Pasada la fecha no se pinta. */
export default function Cuenta({ objetivo, ahora: inicio }: Props) {
  const [ahora, setAhora] = useState(inicio)
  useEffect(() => {
    const tic = () => setAhora(Date.now())
    tic()
    const reloj = window.setInterval(tic, MINUTO_MS / 2)
    return () => window.clearInterval(reloj)
  }, [])

  let resto = Math.floor((objetivo - ahora) / 1000)
  if (resto <= 0) return null
  const celdas = UNIDADES.map(([nombre, segundos]) => {
    const valor = Math.floor(resto / segundos)
    resto %= segundos
    return { nombre, valor }
  })
  return (
    <div className={styles.cuenta} role="timer" aria-label="Tiempo para el Gran Fondo" data-testid="cuenta">
      {celdas.map(c => (
        <div key={c.nombre}><b>{c.valor}</b><span>{c.nombre}</span></div>
      ))}
    </div>
  )
}
