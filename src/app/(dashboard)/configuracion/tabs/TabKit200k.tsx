'use client'

import { useEffect, useState } from 'react'
import { Ticket } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useToast } from '@/components/ui/Toast'
import { MAX_CORTES, MAX_TALLAS_CORTE, type FranelaCorte, type KitConfig } from '@/lib/kit-config'
import styles from '../configuracion.module.css'
import own from './TabKit200k.module.css'

interface Props { businessId: number }

/** Vista previa firmada del kit apagado: 7 días, revocable. Mismo token que Evento › Sitio. */
function VistaPrevia() {
  const { toast } = useToast()
  const [link, setLink] = useState<{ url: string; expira: string } | null>(null)
  const llamar = async (method: 'POST' | 'DELETE'): Promise<{ url?: string; expira?: string } | null> => {
    try {
      const res  = await fetch('/api/config/kit200k/vista-previa', { method })
      const data = await res.json().catch(() => null) as ({ url?: string; expira?: string } & ServerError) | null
      if (!res.ok) { toast(serverMessage(data), 'error'); return null }
      return data ?? {}
    } catch {
      toast('Error de conexión. Intenta de nuevo.', 'error')
      return null
    }
  }
  const crear = async (): Promise<void> => {
    const r = await llamar('POST')
    if (!r?.url) return
    setLink({ url: r.url, expira: r.expira ?? '' })
    try { await navigator.clipboard.writeText(r.url); toast('Enlace de vista previa copiado (vale 7 días).', 'success') } catch { toast('Enlace creado: cópialo del campo.', 'success') }
  }
  const revocar = async (): Promise<void> => {
    if (await llamar('DELETE')) { setLink(null); toast('Enlaces de vista previa revocados.', 'success') }
  }
  return (
    <div>
      <p className={styles.toggleHint}>Con el Kit apagado el público ve el telón. Este enlace privado (7 días, no se indexa) te deja ver y probar el Kit; las reservas de prueba salen marcadas [PRUEBA].</p>
      <div className={own.chips}>
        <button type="button" className={own.mini} onClick={() => void crear()} data-testid="kit-vp-crear">Copiar enlace de vista previa</button>
        <button type="button" className={own.mini} onClick={() => void revocar()} data-testid="kit-vp-revocar">Revocar enlaces</button>
      </div>
      {link && <Input id="kit-vp-url" label="Enlace de vista previa" readOnly value={link.url} onFocus={e => e.currentTarget.select()} />}
    </div>
  )
}

const EMPTY: KitConfig = {
  nombre_evento: '', fecha_texto: '', badge_hero: '', seo_title: '', seo_description: '',
  activo: false, mostrar_en_header: false,
  franela_cortes: [{ nombre: 'Dama', tallas: ['S', 'M', 'L'] }, { nombre: 'Caballero', tallas: ['S', 'M', 'L', 'XL', 'XXL'] }],
}

type TextField = 'nombre_evento' | 'fecha_texto' | 'badge_hero' | 'seo_title'

interface ServerError { error?: string; issues?: { path?: (string | number)[]; message: string }[] }

// Mensaje real del servidor: primer issue de Zod (campo + texto) o el error general.
function serverMessage(data: ServerError | null): string {
  const issue = data?.issues?.[0]
  if (issue) return issue.path?.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message
  return data?.error ?? 'No se pudo guardar la configuración del Kit.'
}

/** Cortes de la franela del kit: nombre + chips de tallas (tocar un chip lo quita). */
function CortesEditor({ cortes, onChange }: { cortes: FranelaCorte[]; onChange: (c: FranelaCorte[]) => void }) {
  const setCorte = (i: number, patch: Partial<FranelaCorte>): void => onChange(cortes.map((c, j) => (j === i ? { ...c, ...patch } : c)))
  const addTalla = (i: number, raw: string): void => {
    const t = raw.trim().toUpperCase()
    if (!t || cortes[i].tallas.some(x => x.toUpperCase() === t) || cortes[i].tallas.length >= MAX_TALLAS_CORTE) return
    setCorte(i, { tallas: [...cortes[i].tallas, t] })
  }
  return (
    <div>
      {cortes.map((c, i) => (
        <div key={i} className={own.corte} data-testid={'kit-corte-' + i}>
          <div className={own.corteCab}>
            <Input id={'kit-corte-nombre-' + i} label={'Corte ' + (i + 1)} value={c.nombre} onChange={e => setCorte(i, { nombre: e.target.value })} maxLength={30} />
            <button type="button" className={own.mini} onClick={() => onChange(cortes.filter((_, j) => j !== i))} disabled={cortes.length <= 1} aria-label={'Quitar corte ' + c.nombre}>Quitar</button>
          </div>
          <div className={own.chips}>
            {c.tallas.map(t => (
              <button key={t} type="button" className={own.chip} onClick={() => setCorte(i, { tallas: c.tallas.filter(x => x !== t) })} aria-label={'Quitar talla ' + t + ' del corte ' + c.nombre}>{t} ×</button>
            ))}
          </div>
          {c.tallas.length < MAX_TALLAS_CORTE && (
            <form className={own.agregarTalla} onSubmit={e => { e.preventDefault(); const inp = e.currentTarget.elements.namedItem('talla') as HTMLInputElement; addTalla(i, inp.value); inp.value = '' }}>
              <input name="talla" placeholder="Agregar talla (ej. 3XL)" maxLength={20} aria-label={'Nueva talla del corte ' + c.nombre} />
              <button type="submit" className={own.mini}>Agregar</button>
            </form>
          )}
        </div>
      ))}
      {cortes.length < MAX_CORTES && (
        <button type="button" className={own.mini} onClick={() => onChange([...cortes, { nombre: '', tallas: ['S', 'M', 'L'] }])} data-testid="kit-agregar-corte">Agregar corte</button>
      )}
    </div>
  )
}

export function TabKit200k({ businessId: _b }: Props) {
  const { toast } = useToast()
  const [config, setConfig]   = useState<KitConfig>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving]   = useState(false)

  useEffect(() => {
    let active = true
    fetch('/api/config/kit200k')
      .then(async res => {
        const data = await res.json().catch(() => null) as ({ config?: KitConfig } & ServerError) | null
        if (!res.ok || !data?.config) throw new Error(serverMessage(data))
        if (active) setConfig(data.config)
      })
      .catch((err: unknown) => {
        if (active) toast(err instanceof Error ? err.message : 'No se pudo cargar la configuración del Kit.', 'error')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [toast])

  const setText = (field: TextField) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setConfig(prev => ({ ...prev, [field]: e.target.value }))

  const save = async () => {
    setSaving(true)
    try {
      const res  = await fetch('/api/config/kit200k', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(config),
      })
      const data = await res.json().catch(() => null) as ({ config?: KitConfig } & ServerError) | null
      if (!res.ok) { toast(serverMessage(data), 'error'); return }
      if (data?.config) setConfig(data.config)
      toast('Configuración del Kit guardada.', 'success')
    } catch {
      toast('Error de conexión. Intenta de nuevo.', 'error')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className={styles.configSection}>
        <div className={styles.pageHeader}>
          <h2 className={styles.pageTitle}>Kit 200K</h2>
        </div>
        <p className={styles.pageSubtitle}>Cargando…</p>
      </div>
    )
  }

  return (
    <div className={styles.configSection}>
      <div className={styles.pageHeader}>
        <h2 className={styles.pageTitle}>Kit 200K</h2>
        <p className={styles.pageSubtitle}>Textos y visibilidad del micrositio de preventa (/kit-200k).</p>
      </div>

      <div className={styles.formCard}>
        <h3 className={styles.formCardTitle}>
          <Ticket size={16} aria-hidden="true" />
          Evento y portada
        </h3>
        <p className={styles.colorDesc}>
          Las imágenes del kit, de sus componentes y de las franelas se editan desde cada producto en Productos.
        </p>
        <div className={styles.formFields}>
          <Input id="kit-nombre-evento" label="Nombre del evento" value={config.nombre_evento} onChange={setText('nombre_evento')} maxLength={120} />
          <Input id="kit-fecha-texto" label="Fecha (texto)" value={config.fecha_texto} onChange={setText('fecha_texto')} maxLength={60} placeholder="8 de septiembre de 2027" />
          <Input
            id="kit-badge-hero"
            label="Texto destacado de la portada"
            value={config.badge_hero}
            onChange={setText('badge_hero')}
            maxLength={160}
            hint="Se muestra sobre el título del Kit. Si lo dejas vacío, no se muestra."
          />
        </div>
      </div>

      <div className={styles.formCard}>
        <h3 className={styles.formCardTitle}>Franela del kit: cortes y tallas</h3>
        <p className={styles.colorDesc}>Cada kit lleva una franela de UN corte. Las tallas de cada corte cambian por edición (hasta {MAX_CORTES} cortes y {MAX_TALLAS_CORTE} tallas cada uno).</p>
        <CortesEditor cortes={config.franela_cortes} onChange={c => setConfig(prev => ({ ...prev, franela_cortes: c }))} />
      </div>

      <div className={styles.formCard}>
        <h3 className={styles.formCardTitle}>SEO</h3>
        <div className={styles.formFields}>
          <Input
            id="kit-seo-title"
            label="Título para buscadores"
            value={config.seo_title}
            onChange={setText('seo_title')}
            maxLength={160}
            hint="Si lo dejas vacío, se usa el título actual del Kit."
          />
          <div className={styles.fieldGroup}>
            <label className={styles.label} htmlFor="kit-seo-description">Descripción para buscadores</label>
            <textarea
              id="kit-seo-description"
              className={styles.textarea}
              value={config.seo_description}
              onChange={e => setConfig(prev => ({ ...prev, seo_description: e.target.value }))}
              maxLength={300}
              rows={3}
            />
          </div>
        </div>
      </div>

      <div className={styles.formCard}>
        <h3 className={styles.formCardTitle}>Visibilidad</h3>
        <div className={styles.toggleRow}>
          <div>
            <p className={styles.toggleLabel}>Venta del kit abierta</p>
            <p className={styles.toggleHint}>Abierta: el público ve la tienda del kit. Cerrada: ve el telón.</p>
          </div>
          <button
            type="button"
            className={`${styles.toggleBtn} ${config.activo ? styles.toggleBtnOn : ''}`}
            onClick={() => setConfig(prev => ({ ...prev, activo: !prev.activo }))}
            aria-pressed={config.activo}
            aria-label="Venta del kit abierta"
          >
            <span className={`${styles.toggleKnob} ${config.activo ? styles.toggleKnobOn : ''}`} />
          </button>
        </div>
        <div className={styles.toggleRow}>
          <div>
            <p className={styles.toggleLabel}>Mostrar enlace en el menú</p>
            <p className={styles.toggleHint}>El enlace &quot;200K&quot; del menú del catálogo. Con la venta cerrada lleva al telón.</p>
          </div>
          <button
            type="button"
            className={`${styles.toggleBtn} ${config.mostrar_en_header ? styles.toggleBtnOn : ''}`}
            onClick={() => setConfig(prev => ({ ...prev, mostrar_en_header: !prev.mostrar_en_header }))}
            aria-pressed={config.mostrar_en_header}
            aria-label="Mostrar enlace en el menú"
          >
            <span className={`${styles.toggleKnob} ${config.mostrar_en_header ? styles.toggleKnobOn : ''}`} />
          </button>
        </div>
        <p className={styles.toggleHint} data-testid="kit-estado-publico" role="status">
          Hoy el público ve: {config.activo ? 'la tienda del kit' : 'el telón (Muy pronto)'}
        </p>
        <VistaPrevia />
      </div>

      <div className={styles.saveRow}>
        <Button variant="primary" onClick={() => void save()} loading={saving}>Guardar</Button>
      </div>
    </div>
  )
}
