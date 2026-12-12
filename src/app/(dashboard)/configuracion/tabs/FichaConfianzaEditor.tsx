'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'
import { FICHA_CONFIANZA_MAX_CHARS, FICHA_CONFIANZA_MAX_ITEMS, fichaConfianzaInputSchema } from '@/lib/ficha-confianza'
import cfg from '../configuracion.module.css'
import styles from './TrustStripEditor.module.css'

/** Sección "Confianza en la ficha": una línea por texto corto; sin textos, la ficha no muestra el bloque. */
export function FichaConfianzaEditor() {
  const { toast } = useToast()
  const [text, setText] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    fetch('/api/config/catalog')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { catalog?: { ficha_confianza?: string[] } } | null) => {
        if (!active) return
        if (!d?.catalog?.ficha_confianza) { setLoadFailed(true); return }
        setText(d.catalog.ficha_confianza.join('\n'))
        setLoaded(true)
      })
      .catch(() => { if (active) setLoadFailed(true) })
    return () => { active = false }
  }, [])

  const save = async () => {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
    const parsed = fichaConfianzaInputSchema.safeParse(lines)
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Datos inválidos'); return }
    setSaving(true)
    setError('')
    try {
      const res = await fetch('/api/config/catalog', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ ficha_confianza: parsed.data }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => null) as { issues?: { message: string }[]; error?: string } | null
        throw new Error(j?.issues?.[0]?.message ?? j?.error ?? 'No se pudo guardar.')
      }
      setText(parsed.data.join('\n'))
      toast(parsed.data.length > 0 ? 'Confianza de la ficha guardada.' : 'Bloque de confianza quitado de la ficha.', 'success')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={cfg.formCard} data-testid="ficha-confianza-editor">
      <h3 className={cfg.formCardTitle}>Confianza en la ficha</h3>
      <p className={cfg.colorDesc}>
        Textos cortos que aparecen bajo el precio de cada producto, uno por línea (máximo {FICHA_CONFIANZA_MAX_ITEMS}). Escribe solo
        lo que de verdad ofreces: por ejemplo, «Retiro en tienda» o «Producto original». Si lo dejas vacío, no se muestra nada.
      </p>
      {loadFailed && <p className={styles.error} role="alert">No se pudo cargar. Recarga la página para editarlo.</p>}
      <label className={styles.field}>
        <span className={styles.label}>Textos (uno por línea)</span>
        <textarea
          className={styles.input}
          rows={4}
          value={text}
          disabled={!loaded}
          aria-label="Textos de confianza de la ficha"
          data-testid="ficha-confianza-texto"
          onChange={e => setText(e.target.value)}
        />
        <span className={styles.counter}>Hasta {FICHA_CONFIANZA_MAX_CHARS} caracteres por línea</span>
      </label>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}>
        <Button variant="primary" onClick={save} loading={saving} disabled={!loaded} data-testid="ficha-confianza-guardar">Guardar confianza</Button>
      </div>
    </div>
  )
}
