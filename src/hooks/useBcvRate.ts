'use client'

import { useEffect, useState } from 'react'
import { fmtBsTexto } from '@/lib/format-bs'

/**
 * Tasa BCV activa del negocio (GET /api/rates/bcv) para mostrar el equivalente en Bs junto a cada monto en $.
 * Sin tasa devuelve null y `fmtBs` da '': nunca se bloquea nada por falta de tasa.
 */
export function useBcvRate(): { rate: number | null; fmtBs: (usd: number) => string } {
  const [rate, setRate] = useState<number | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    fetch('/api/rates/bcv', { signal: ctrl.signal })
      .then(r => (r.ok ? r.json() as Promise<{ rate?: number | string }> : null))
      .then(d => { const n = Number(d?.rate); if (n > 0) setRate(n) })
      .catch(() => { /* sin tasa: solo se muestra $ */ })
    return () => ctrl.abort()
  }, [])
  return { rate, fmtBs: (usd: number) => (rate ? fmtBsTexto(usd * rate) : '') }
}
