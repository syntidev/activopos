'use client'

import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Angry, Check, ExternalLink, Frown, Laugh, Meh, Smile } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import QRCode from 'qrcode'
import { CHIP_TEXTO, OPINION_CHIPS, TEXTO_GOOGLE, type OpinionChip, type OpinionPublica } from '@/types/opinion'
import s from './OpinionForm.module.css'

/**
 * Opinión privada de 1 toque (5 caras) + "¿qué estuvo mejor?" + comentario opcional. La usan la página pública /opina/<token>
 * (modo 'qr': el cliente en su teléfono) y "Pásale la tableta" (modo 'tableta': el teléfono es del local).
 *
 * REGLA LEGAL (política de reseñas de Google): el bloque de Google se pinta SIEMPRE que el negocio lo configuró, antes de
 * elegir, con cualquier cara elegida y después de enviar. Nunca depende de la nota. Sin premios y sin pedir nombres.
 * En la tableta Google sale como QR: el cliente reseña desde SU teléfono, no con la cuenta de Google del local.
 * Servicio verificable: con `publica.preguntas` (solo QR) se piden 0 a 2 confirmaciones sí/no de los rituales de su mesa.
 * Opcionales: no bloquean el envío ni cambian el bloque de Google.
 */
interface Props {
  token:     string
  publica:   OpinionPublica
  modo:      'qr' | 'tableta'
  /** Tras guardar (la tableta vuelve sola a la cuenta). */
  onEnviada?: () => void
  /** Cualquier toque: reinicia la cuenta regresiva de inactividad de la tableta. */
  onActividad?: () => void
}

interface Cara { valor: number; texto: string; Icon: LucideIcon }
const CARAS: Cara[] = [
  { valor: 1, texto: 'Muy mal',   Icon: Angry },
  { valor: 2, texto: 'Mal',       Icon: Frown },
  { valor: 3, texto: 'Normal',    Icon: Meh },
  { valor: 4, texto: 'Bien',      Icon: Smile },
  { valor: 5, texto: 'Excelente', Icon: Laugh },
]
const tono = (v: number): 'baja' | 'media' | 'alta' => (v <= 2 ? 'baja' : v === 3 ? 'media' : 'alta')

function BloqueGoogle({ url, modo }: { url: string; modo: Props['modo'] }) {
  const [qr, setQr] = useState<string | null>(null)
  useEffect(() => {
    if (modo !== 'tableta') return
    let vivo = true
    QRCode.toDataURL(url, { width: 176, margin: 1, errorCorrectionLevel: 'M' }).then(d => { if (vivo) setQr(d) }).catch(() => {})
    return () => { vivo = false }
  }, [url, modo])

  return (
    <aside className={s.google} data-testid="opinion-google" aria-label="Reseña en Google">
      <p className={s.googleTexto}>{TEXTO_GOOGLE}</p>
      {modo === 'tableta' ? (
        <div className={s.googleQr}>
          {/* eslint-disable-next-line @next/next/no-img-element -- QR generado en el cliente (data URL) */}
          {qr ? <img src={qr} alt="Código QR para reseñar en Google" width={176} height={176} /> : <span className={s.qrVacio} />}
          <span>Escanéalo con tu teléfono</span>
        </div>
      ) : (
        <a className={s.googleBoton} href={url} target="_blank" rel="noopener noreferrer" data-testid="opinion-google-boton">
          Contarlo en Google <ExternalLink size={16} aria-hidden="true" />
        </a>
      )}
    </aside>
  )
}

export function OpinionForm({ token, publica, modo, onEnviada, onActividad }: Props) {
  const reducir = useReducedMotion()
  const [rating, setRating] = useState<number | null>(null)
  const [chips, setChips] = useState<OpinionChip[]>([])
  /** Respuestas sí/no a las preguntas de su mesa (id → sí). Opcionales: sin responder no se envían. */
  const [respuestas, setRespuestas] = useState<Record<number, boolean>>({})
  const preguntas = publica.preguntas ?? []
  const [comentario, setComentario] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [enviada, setEnviada] = useState(false)

  const toggle = (c: OpinionChip): void => setChips(cs => (cs.includes(c) ? cs.filter(x => x !== c) : [...cs, c]))
  /** Un segundo toque en la misma respuesta la quita (vuelve a "sin responder"). */
  const responder = (id: number, si: boolean): void => setRespuestas(r => {
    const { [id]: previa, ...resto } = r
    return previa === si ? resto : { ...resto, [id]: si }
  })

  const enviar = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (!rating || enviando) return
    setEnviando(true); setError(null)
    try {
      const res = await fetch(`/api/public/opinion/${encodeURIComponent(token)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rating, chips, ...(comentario.trim() ? { comentario: comentario.trim() } : {}),
          ...(preguntas.length > 0 ? { confirmaciones: preguntas.flatMap(p => (p.id in respuestas ? [{ id: p.id, si: respuestas[p.id] }] : [])) } : {}),
        }),
      })
      if (res.ok) { setEnviada(true); onEnviada?.(); return }
      const j = await res.json().catch(() => null) as { error?: string } | null
      setError(j?.error ?? 'No pudimos guardar tu opinión. Intenta de nuevo.')
    } catch {
      setError('Sin conexión. Revisa tu internet e intenta de nuevo.')
    } finally {
      setEnviando(false)
    }
  }

  const transicion = reducir ? { duration: 0 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] as const }

  return (
    <div className={s.raiz} data-modo={modo} onPointerDown={onActividad} onKeyDown={onActividad}>
      <header className={s.cabecera}>
        {publica.logo_url
          // eslint-disable-next-line @next/next/no-img-element -- logo del negocio (ruta /uploads/ ya validada)
          ? <img className={s.logo} src={publica.logo_url} alt="" />
          : <span className={s.inicial} aria-hidden="true">{publica.negocio.trim().charAt(0).toUpperCase() || 'A'}</span>}
        <p className={s.negocio}>{publica.negocio}</p>
      </header>

      <AnimatePresence mode="wait" initial={false}>
        {enviada ? (
          <motion.section key="gracias" className={s.gracias} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={transicion} data-testid="opinion-gracias" aria-live="polite">
            <span className={s.check} aria-hidden="true"><Check size={28} strokeWidth={2.5} /></span>
            <h1 className={s.titulo}>¡Gracias por contarnos!</h1>
            <p className={s.sub}>Tu opinión le llega directo al equipo de {publica.negocio}.</p>
          </motion.section>
        ) : (
          <motion.form key="form" className={s.form} onSubmit={e => { void enviar(e) }} exit={{ opacity: 0 }} transition={transicion} data-testid="opinion-form">
            <h1 className={s.titulo}>¿Cómo te atendimos hoy?</h1>
            <p className={s.sub}>Un toque basta. Es privado: lo lee el equipo del local.</p>

            <div className={s.caras} role="radiogroup" aria-label="Calificación">
              {CARAS.map(({ valor, texto, Icon }) => (
                <button
                  key={valor}
                  type="button"
                  role="radio"
                  aria-checked={rating === valor}
                  className={s.cara}
                  data-tono={tono(valor)}
                  data-testid={`opinion-cara-${valor}`}
                  onClick={() => setRating(valor)}
                >
                  <Icon size={34} strokeWidth={1.75} aria-hidden="true" />
                  <span>{texto}</span>
                </button>
              ))}
            </div>

            <AnimatePresence initial={false}>
              {rating !== null && (
                <motion.div key="detalle" className={s.detalle} initial={{ opacity: 0, y: reducir ? 0 : -6 }} animate={{ opacity: 1, y: 0 }} transition={transicion}>
                  <fieldset className={s.grupo}>
                    <legend className={s.leyenda}>¿Qué estuvo mejor? <span>(opcional)</span></legend>
                    <div className={s.chips}>
                      {OPINION_CHIPS.map(c => (
                        <button key={c} type="button" className={s.chip} aria-pressed={chips.includes(c)} onClick={() => toggle(c)} data-testid={`opinion-chip-${c}`}>
                          {chips.includes(c) && <Check size={14} aria-hidden="true" />}{CHIP_TEXTO[c]}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  {preguntas.map(p => (
                    <fieldset key={p.id} className={s.grupo} data-testid={`opinion-pregunta-${p.id}`}>
                      <legend className={s.leyenda}>{p.texto} <span>(opcional)</span></legend>
                      <div className={s.chips}>
                        {([['si', true, 'Sí'], ['no', false, 'No']] as const).map(([k, valor, texto]) => (
                          <button
                            key={k} type="button" className={s.chip} aria-pressed={respuestas[p.id] === valor}
                            onClick={() => responder(p.id, valor)} data-testid={`opinion-pregunta-${p.id}-${k}`}
                          >
                            {respuestas[p.id] === valor && <Check size={14} aria-hidden="true" />}{texto}
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  ))}
                  <label className={s.grupo}>
                    <span className={s.leyenda}>¿Algo más que quieras decirnos? <span>(opcional)</span></span>
                    <textarea className={s.texto} value={comentario} maxLength={500} rows={3} onChange={e => setComentario(e.target.value)} data-testid="opinion-comentario" />
                  </label>
                  {error && <p className={s.error} role="alert" data-testid="opinion-error">{error}</p>}
                  <button type="submit" className={s.enviar} disabled={enviando} data-testid="opinion-enviar">
                    {enviando ? 'Enviando…' : 'Enviar opinión'}
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.form>
        )}
      </AnimatePresence>

      {publica.google_url && <BloqueGoogle url={publica.google_url} modo={modo} />}
    </div>
  )
}
