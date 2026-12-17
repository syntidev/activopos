'use client'

import { useCallback, useEffect, useState } from 'react'
import { MessageSquareHeart, ShieldCheck } from 'lucide-react'
import { BarraGuardar, Campo, FilaSwitch, Seccion } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { TEXTO_GOOGLE, type OpinionSettings } from '@/types/opinion'
import own from './TabOpinion.module.css'

/**
 * Configuración › Opinión del cliente (settings.opinion, API /api/config/opinion). Componente propio: Configuración se
 * reorganiza en paralelo y esta pestaña no depende de las demás.
 *   - Interruptor general (página pública y "Pásale la tableta").
 *   - QR en el ticket (térmico, HTML) y en el comprobante imagen: opcional.
 *   - Enlace de Google para reseñar (o Place ID). Se muestra a TODOS los clientes (política de reseñas de Google).
 */
export function TabOpinion() {
  const { toast } = useToast()
  const [base, setBase] = useState<OpinionSettings | null>(null)
  const [activo, setActivo] = useState(false)
  const [qr, setQr] = useState(false)
  const [google, setGoogle] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [cargaError, setCargaError] = useState('')
  const [guardando, setGuardando] = useState(false)

  const cargar = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch('/api/config/opinion', { cache: 'no-store' })
      const j = await res.json() as { config?: OpinionSettings; error?: string }
      if (!res.ok || !j.config) throw new Error(j.error ?? 'No se pudo cargar')
      setBase(j.config); setActivo(j.config.activo); setQr(j.config.qr_ticket); setGoogle(j.config.google_url ?? '')
      setCargaError('')
    } catch (e) {
      setCargaError(e instanceof Error ? e.message : 'No se pudo cargar')
    }
  }, [])

  useEffect(() => { void cargar() }, [cargar])

  if (cargaError) return <p role="alert">{cargaError}</p>
  if (!base) return <p className={own.muted}>Cargando…</p>

  const sucio = activo !== base.activo || qr !== base.qr_ticket || google.trim() !== (base.google_url ?? '')

  const guardar = async (): Promise<void> => {
    setGuardando(true); setError(undefined)
    try {
      const res = await fetch('/api/config/opinion', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activo, qr_ticket: qr, google: google.trim() }),
      })
      const j = await res.json() as { error?: string; field?: string }
      if (!res.ok) {
        if (j.field === 'google') { setError(j.error); return }
        throw new Error(j.error ?? 'No se pudo guardar')
      }
      toast('Opinión del cliente guardada', 'success')
      await cargar()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'No se pudo guardar', 'error')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className={own.raiz} data-testid="tab-opinion">
      <Seccion
        titulo="Opinión del cliente"
        descripcion="El cliente califica su atención con un toque. Es privado: lo lees tú en Reportes › Opiniones y te avisamos si alguien califica con 1 o 2."
        icono={<MessageSquareHeart size={18} aria-hidden="true" />}
      >
        <FilaSwitch
          etiqueta="Recibir opiniones"
          ayuda="Activa la página de opinión y el botón «Pásale la tableta» tras cobrar (Modo Caja y Modo mesero)."
          activo={activo}
          onChange={setActivo}
        />
        <FilaSwitch
          etiqueta="QR de opinión en el ticket"
          ayuda="Imprime un QR y «¿Cómo te atendimos?» al pie del ticket y del comprobante en imagen. Respeta el ticket simple."
          activo={qr}
          onChange={setQr}
          disabled={!activo}
        />
      </Seccion>

      <Seccion
        titulo="Reseñas en Google"
        descripcion={`En la pantalla de opinión el cliente lee: «${TEXTO_GOOGLE}» y ve el botón a Google, sea cual sea su nota.`}
        icono={<ShieldCheck size={18} aria-hidden="true" />}
      >
        <Campo
          label="Enlace para reseñar en Google (o Place ID)"
          hint="Ejemplo: https://g.page/r/… o ChIJ… Déjalo vacío si no quieres mostrar Google."
          value={google}
          onChange={e => { setGoogle(e.target.value); setError(undefined) }}
          error={error}
          inputMode="url"
          autoComplete="off"
          data-testid="opinion-google-campo"
        />
        <p className={own.regla}>
          Regla de Google que el sistema ya cumple: el enlace se ofrece a todos los clientes (no solo a los contentos), sin
          premios ni descuentos por reseñar, sin pedir que nombren a un mesero y sin cuotas de reseñas para el equipo.
        </p>
      </Seccion>

      <BarraGuardar onGuardar={() => { void guardar() }} guardando={guardando} disabled={!sucio} estado={sucio ? 'Cambios sin guardar' : undefined} />
    </div>
  )
}
