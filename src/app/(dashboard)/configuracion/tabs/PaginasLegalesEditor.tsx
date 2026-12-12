'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'
import { PAGINAS_AYUDA, type PaginaAyuda } from '@/lib/catalog/nav'
import { PAGINA_MAX_CHARS, PAGINA_PLACEHOLDER, PAGINA_TITULO, paginasInputSchema } from '@/lib/paginas-legales'
import cfg from '../configuracion.module.css'
import styles from './TrustStripEditor.module.css'

type Textos = Record<PaginaAyuda, string>
const VACIOS: Textos = { pagos: '', envios: '', cambios: '' }

/** Sección "Páginas": un texto por página de ayuda (Markdown simple). Vacía = no se publica ni aparece en el pie del catálogo. */
export function PaginasLegalesEditor() {
  const { toast } = useToast()
  const [textos, setTextos] = useState<Textos>(VACIOS)
  const [loaded, setLoaded] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    fetch('/api/config/catalog')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { catalog?: { paginas_legales?: Textos } } | null) => {
        if (!active) return
        if (!d?.catalog?.paginas_legales) { setLoadFailed(true); return }
        setTextos({ ...VACIOS, ...d.catalog.paginas_legales })
        setLoaded(true)
      })
      .catch(() => { if (active) setLoadFailed(true) })
    return () => { active = false }
  }, [])

  const save = async () => {
    const parsed = paginasInputSchema.safeParse(textos)
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Datos inválidos'); return }
    setSaving(true)
    setError('')
    try {
      const res = await fetch('/api/config/catalog', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ paginas_legales: parsed.data }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => null) as { issues?: { message: string }[]; error?: string } | null
        throw new Error(j?.issues?.[0]?.message ?? j?.error ?? 'No se pudo guardar.')
      }
      setTextos(parsed.data)
      toast('Páginas guardadas. Las que quedaron vacías no se publican.', 'success')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={cfg.formCard} data-testid="paginas-legales-editor">
      <h3 className={cfg.formCardTitle}>Páginas de ayuda</h3>
      <p className={cfg.colorDesc}>
        Formas de pago, envíos y cambios: escribe lo que de verdad aplica a tu negocio. Usa «## Título» para secciones y «- » para listas.
        Si una página queda vacía, no se publica ni aparece en el pie. El texto gris es solo una guía y no se publica.
      </p>
      {loadFailed && <p className={styles.error} role="alert">No se pudo cargar. Recarga la página para editarlo.</p>}
      {PAGINAS_AYUDA.map(k => (
        <label key={k} className={styles.field}>
          <span className={styles.label}>{PAGINA_TITULO[k]}</span>
          <textarea
            className={styles.input}
            rows={8}
            value={textos[k]}
            disabled={!loaded}
            placeholder={PAGINA_PLACEHOLDER[k]}
            aria-label={`Texto de ${PAGINA_TITULO[k]}`}
            data-testid={`pagina-${k}`}
            onChange={e => setTextos(t => ({ ...t, [k]: e.target.value }))}
          />
          <span className={styles.counter}>{textos[k].length} / {PAGINA_MAX_CHARS}</span>
        </label>
      ))}
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}>
        <Button variant="primary" onClick={save} loading={saving} disabled={!loaded} data-testid="paginas-guardar">Guardar páginas</Button>
      </div>
    </div>
  )
}
