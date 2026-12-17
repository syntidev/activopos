'use client'

import { useEffect, useState } from 'react'
import { Ticket } from 'lucide-react'
import { BarraGuardar, Campo, CampoConAccion, FilaSwitch, GrupoChips, Seccion } from '@/components/ui'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'
import { ETIQUETA_MENU_CERRADO, MAX_CORTES, MAX_TALLAS_CORTE, type FranelaCorte, type KitConfig } from '@/lib/kit-config'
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
    <>
      <p className={styles.toggleHint}>Con el Kit apagado el público ve el telón. Este enlace privado (7 días, no se indexa) te deja ver y probar el Kit; las reservas de prueba salen marcadas [PRUEBA].</p>
      <div className={own.acciones}>
        <Button variant="secondary" size="sm" onClick={() => void crear()} data-testid="kit-vp-crear">Copiar enlace de vista previa</Button>
        <Button variant="secondary" size="sm" onClick={() => void revocar()} data-testid="kit-vp-revocar">Revocar enlaces</Button>
      </div>
      {link && <Campo id="kit-vp-url" label="Enlace de vista previa" readOnly value={link.url} onFocus={e => e.currentTarget.select()} />}
    </>
  )
}

const EMPTY: KitConfig = {
  nombre_evento: '', fecha_texto: '', badge_hero: '', seo_title: '', seo_description: '',
  activo: false, mostrar_en_header: false, etiqueta_menu: ETIQUETA_MENU_CERRADO,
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
  const addTalla = (i: number, raw: string): string | null => {
    const t = raw.trim().toUpperCase()
    if (!t) return null
    if (cortes[i].tallas.some(x => x.toUpperCase() === t)) return `La talla ${t} ya está en este corte.`
    if (cortes[i].tallas.length >= MAX_TALLAS_CORTE) return `Máximo ${MAX_TALLAS_CORTE} tallas por corte.`
    setCorte(i, { tallas: [...cortes[i].tallas, t] })
    return null
  }
  return (
    <>
      {cortes.map((c, i) => (
        <div key={i} className={own.corte} data-testid={'kit-corte-' + i}>
          <CampoConAccion
            id={'kit-corte-nombre-' + i}
            label={'Corte ' + (i + 1)}
            value={c.nombre}
            onChange={e => setCorte(i, { nombre: e.target.value })}
            maxLength={30}
            accion={{ texto: 'Quitar', onClick: () => onChange(cortes.filter((_, j) => j !== i)), disabled: cortes.length <= 1, ariaLabel: 'Quitar corte ' + c.nombre }}
          />
          <GrupoChips
            etiqueta={'Tallas del corte ' + c.nombre}
            chips={c.tallas}
            onQuitar={t => setCorte(i, { tallas: c.tallas.filter(x => x !== t) })}
            agregar={c.tallas.length < MAX_TALLAS_CORTE ? { label: 'Agregar talla', placeholder: 'ej. 3XL', maxLength: 20, onAgregar: v => addTalla(i, v) } : undefined}
          />
        </div>
      ))}
      {cortes.length < MAX_CORTES && (
        <Button variant="secondary" size="sm" onClick={() => onChange([...cortes, { nombre: '', tallas: ['S', 'M', 'L'] }])} data-testid="kit-agregar-corte">Agregar corte</Button>
      )}
    </>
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

      <Seccion
        titulo="Evento y portada"
        icono={<Ticket size={16} aria-hidden="true" />}
        descripcion="Las imágenes del kit, de sus componentes y de las franelas se editan desde cada producto en Productos."
      >
        <Campo id="kit-nombre-evento" label="Nombre del evento" value={config.nombre_evento} onChange={setText('nombre_evento')} maxLength={120} />
        <Campo id="kit-fecha-texto" label="Fecha (texto)" value={config.fecha_texto} onChange={setText('fecha_texto')} maxLength={60} placeholder="8 de septiembre de 2027" />
        <Campo
          id="kit-badge-hero"
          label="Texto destacado de la portada"
          value={config.badge_hero}
          onChange={setText('badge_hero')}
          maxLength={160}
          hint="Se muestra sobre el título del Kit. Si lo dejas vacío, no se muestra."
        />
      </Seccion>

      <Seccion
        titulo="Franela del kit: cortes y tallas"
        descripcion={`Cada kit lleva una franela de UN corte. Las tallas de cada corte cambian por edición (hasta ${MAX_CORTES} cortes y ${MAX_TALLAS_CORTE} tallas cada uno).`}
      >
        <CortesEditor cortes={config.franela_cortes} onChange={c => setConfig(prev => ({ ...prev, franela_cortes: c }))} />
      </Seccion>

      <Seccion titulo="SEO">
        <Campo
          id="kit-seo-title"
          label="Título para buscadores"
          value={config.seo_title}
          onChange={setText('seo_title')}
          maxLength={160}
          hint="Si lo dejas vacío, se usa el título actual del Kit."
        />
        <Campo
          as="textarea"
          id="kit-seo-description"
          label="Descripción para buscadores"
          value={config.seo_description}
          onChange={e => setConfig(prev => ({ ...prev, seo_description: e.target.value }))}
          maxLength={300}
          rows={3}
        />
      </Seccion>

      <Seccion titulo="Visibilidad">
        <FilaSwitch
          etiqueta="Venta del kit abierta"
          ayuda="Abierta: el público ve la tienda del kit. Cerrada: ve el telón."
          activo={config.activo}
          onChange={activo => setConfig(prev => ({ ...prev, activo }))}
        />
        <FilaSwitch
          etiqueta="Mostrar enlace en el menú"
          ayuda={'Abierta, el enlace dice "200K" y lleva al kit. Cerrada, lleva al telón con el texto de abajo.'}
          activo={config.mostrar_en_header}
          onChange={mostrar_en_header => setConfig(prev => ({ ...prev, mostrar_en_header }))}
        />
        <Campo
          id="kit-etiqueta-menu"
          label="Texto del enlace mientras la venta está cerrada"
          value={config.etiqueta_menu}
          onChange={e => setConfig(prev => ({ ...prev, etiqueta_menu: e.target.value }))}
          maxLength={40}
          placeholder={ETIQUETA_MENU_CERRADO}
          hint="Lo que ve el cliente en el menú de la tienda mientras está el telón. Al abrir la venta cambia solo a «200K»."
          data-testid="kit-etiqueta-menu"
        />
        <p className={styles.toggleHint} data-testid="kit-estado-publico" role="status">
          Hoy el público ve: {config.activo ? 'la tienda del kit' : 'el telón (Muy pronto)'}
        </p>
        <VistaPrevia />
      </Seccion>

      <BarraGuardar onGuardar={() => void save()} guardando={saving} />
    </div>
  )
}
