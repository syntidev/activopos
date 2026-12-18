'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle } from 'lucide-react'
import styles from './Kredix.module.css'

/** Escritorio (admin): aviso si hay envíos a Kredix con error o rechazados. Nada sin el puente o sin problemas. */
export function KredixAvisoEscritorio() {
  const [n, setN] = useState<{ error: number; rechazado: number } | null>(null)
  useEffect(() => {
    fetch('/api/integraciones/kredix/resumen').then(r => r.ok ? r.json() as Promise<{ error: number; rechazado: number }> : null)
      .then(j => setN(j)).catch(() => {})
  }, [])
  if (!n || n.error + n.rechazado === 0) return null
  const partes = [n.rechazado > 0 ? `${n.rechazado} rechazado${n.rechazado === 1 ? '' : 's'}` : '', n.error > 0 ? `${n.error} con error` : ''].filter(Boolean).join(' y ')
  return (
    <div className={styles.avisoEscritorio} role="status" data-testid="kredix-aviso-escritorio">
      <span className={styles.muted}><AlertTriangle size={18} aria-hidden="true" /> Envíos a Kredix: {partes}.</span>
      <Link className={styles.enlace} href="/configuracion?tab=kredix">Revisar</Link>
    </div>
  )
}
