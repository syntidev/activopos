'use client'

import { useState, useEffect, useCallback } from 'react'
import { Building2, Upload, Store, FileText, Phone } from 'lucide-react'
import { Button }   from '@/components/ui/Button'
import { Input }    from '@/components/ui/Input'
import { useToast } from '@/components/ui/Toast'
import { ImageField } from '@/components/ui/ImageField'
import type { BusinessConfig } from '@/types'
import styles from '../configuracion.module.css'
import { useGuardadoSeccion } from '../guardado'
import { HorarioSemanal } from './HorarioSemanal'

/**
 * Las tres piezas de Business que antes vivían juntas en "Empresa", cada una en su sección (secciones.ts):
 *  - datos     → Mi negocio › Datos del negocio (logo ÚNICO, nombre, RIF, dirección, teléfono/WhatsApp ÚNICO, correo).
 *  - vitrina   → Catálogo y carta › Textos y horario (título, descripción, moneda visible, Instagram, horario).
 *  - documento → Tickets e impresión (tipo de documento de venta y condiciones de cotización).
 * Cada pieza guarda SOLO sus campos, con la barra de guardado de su sección.
 */
export type ParteEmpresa = 'datos' | 'vitrina' | 'documento'

interface Props {
  businessId: number
  parte: ParteEmpresa
  /** Catálogo estándar/premium: horario semanal (Abierto/Cerrado del catálogo). La Carta lo tiene en su sección. */
  horarioSemanal?: boolean
}

type PosMode = 'ticket' | 'invoice'

interface EmpresaForm {
  name:             string
  legal_name:       string
  rif:              string
  address:          string
  city:             string
  state:            string
  phone:            string
  email:            string
  quotation_footer: string
  pos_mode:         PosMode
  catalog_title:    string
  catalog_desc:     string
  catalog_desc_enabled: boolean
  catalog_default_currency: 'usd' | 'bs' | 'both'
  catalog_instagram: string
  catalog_hours:     string
}

const EMPTY_FORM: EmpresaForm = {
  name: '', legal_name: '', rif: '', address: '', city: '', state: '', phone: '', email: '', quotation_footer: '',
  pos_mode: 'ticket',
  catalog_title: '', catalog_desc: '', catalog_desc_enabled: true,
  catalog_default_currency: 'usd',
  catalog_instagram: '', catalog_hours: '',
}

export function TabEmpresa({ businessId: _businessId, parte, horarioSemanal = false }: Props) {
  const { toast } = useToast()

  const [loading, setLoading]         = useState(true)
  const [saving, setSaving]           = useState(false)
  const [form, setForm]               = useState<EmpresaForm>(EMPTY_FORM)
  const [base, setBase]               = useState<EmpresaForm>(EMPTY_FORM)
  const [logoPath, setLogoPath]       = useState<string | null>(null)

  const fetchConfig = useCallback(async () => {
    setLoading(true)
    try {
      const res  = await fetch('/api/config/business')
      if (!res.ok) throw new Error()
      const body = await res.json() as { ok: boolean; business: BusinessConfig }
      const b    = body.business
      const cargado: EmpresaForm = {
        name:       b.name       ?? '',
        legal_name: b.legal_name ?? '',
        rif:        b.rif        ?? '',
        address:    b.address    ?? '',
        city:       b.city       ?? '',
        state:      b.state      ?? '',
        phone:      b.phone      ?? '',
        email:      b.email      ?? '',
        quotation_footer: b.quotation_footer ?? '',
        pos_mode: b.pos_mode ?? 'ticket',
        catalog_title:        b.catalog_title ?? '',
        catalog_desc:         b.catalog_desc ?? '',
        catalog_desc_enabled: b.catalog_desc_enabled ?? true,
        catalog_default_currency: b.catalog_default_currency ?? 'usd',
        catalog_instagram: b.catalog_instagram ?? '',
        catalog_hours:     b.catalog_hours ?? '',
      }
      setForm(cargado)
      setBase(cargado)
      setLogoPath(b.logo_path)
    } catch {
      toast('Error al cargar los datos de la empresa.', 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => { void fetchConfig() }, [fetchConfig])

  const set = (field: keyof EmpresaForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm(prev => ({ ...prev, [field]: e.target.value }))

  const CAMPOS: Record<ParteEmpresa, ReadonlyArray<keyof EmpresaForm>> = {
    datos:     ['name', 'legal_name', 'rif', 'address', 'city', 'state', 'phone', 'email'],
    vitrina:   ['catalog_title', 'catalog_desc', 'catalog_desc_enabled', 'catalog_default_currency', 'catalog_instagram', 'catalog_hours'],
    documento: ['pos_mode', 'quotation_footer'],
  }
  const dirty = !loading && CAMPOS[parte].some(k => form[k] !== base[k])
  const valido = parte !== 'datos' || form.name.trim() !== ''

  const handleSave = async (): Promise<boolean> => {
    if (parte === 'datos' && !form.name.trim()) { toast('El nombre del negocio es obligatorio.', 'error'); return false }
    setSaving(true)
    try {
      const todo = {
          name:       form.name.trim(),
          legal_name: form.legal_name.trim() || null,
          rif:        form.rif.trim()        || null,
          address:    form.address.trim()    || null,
          city:       form.city.trim()       || null,
          state:      form.state.trim()      || null,
          phone:      form.phone.trim()      || null,
          email:      form.email.trim()      || null,
          // Sin || null: el schema no tiene .nullable() para este campo — enviar null
          // aquí produciría 400 "Datos inválidos". String vacío sí es válido y permite borrar el texto.
          quotation_footer: form.quotation_footer.trim(),
          pos_mode: form.pos_mode,
          catalog_title:        form.catalog_title.trim() || null,
          catalog_desc:         form.catalog_desc.trim() || null,
          catalog_desc_enabled: form.catalog_desc_enabled,
          catalog_default_currency: form.catalog_default_currency,
          catalog_instagram: form.catalog_instagram.trim().replace(/^@+/, '') || null,
          catalog_hours:     form.catalog_hours.trim() || null,
      }
      const cuerpo = Object.fromEntries(CAMPOS[parte].map(k => [k, todo[k]]))
      const res = await fetch('/api/config/business', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(cuerpo),
      })
      if (!res.ok) throw new Error()
      setBase(prev => ({ ...prev, ...Object.fromEntries(CAMPOS[parte].map(k => [k, form[k]])) }))
      toast(parte === 'datos' ? 'Datos del negocio guardados.' : parte === 'vitrina' ? 'Textos del catálogo guardados.' : 'Documentos guardados.', 'success')
      return true
    } catch {
      toast('Error al guardar.', 'error')
      return false
    } finally {
      setSaving(false)
    }
  }
  const enBarra = useGuardadoSeccion(`empresa-${parte}`, dirty, handleSave, valido)

  // El logo se guarda al instante, tanto al subir como al quitar (comportamiento
  // previo al subir); ImageField muestra el error si esto rechaza.
  const saveLogo = async (url: string | null) => {
    const res = await fetch('/api/config/business', {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ logo_path: url }),
    })
    if (!res.ok) throw new Error(url ? 'No se pudo guardar el logo.' : 'No se pudo quitar el logo.')
    setLogoPath(url)
    toast(url ? 'Logo guardado correctamente.' : 'Logo quitado.', 'success')
  }

  if (loading) {
    return (
      <div className={styles.loadingState}>
        <Building2 size={24} className={styles.spinner} aria-hidden="true" />
        <span>Cargando...</span>
      </div>
    )
  }

  const guardarPropio = !enBarra && (
    <div className={styles.saveRow}>
      <Button variant="primary" onClick={() => { void handleSave() }} loading={saving} disabled={!dirty}>
        Guardar cambios
      </Button>
    </div>
  )

  if (parte === 'documento') {
    return (
      <div className={styles.configSection}>
        <div className={styles.formCard} data-ajuste="tipo-documento">
          <h3 className={styles.formCardTitle}>
            <FileText size={16} aria-hidden="true" />
            Tipo de documento de venta
          </h3>
          <div className={styles.fieldGroup} role="radiogroup" aria-label="Tipo de documento de venta">
            <div className={styles.posModeOptions}>
              <label className={`${styles.posModeOption} ${form.pos_mode === 'ticket' ? styles.posModeOptionActive : ''}`}>
                {/* ui-ok: radio nativo dentro de la opción-tarjeta (mismo patrón que Favoritos y Financiamiento) */}
                <input
                  type="radio"
                  name="pos_mode"
                  value="ticket"
                  checked={form.pos_mode === 'ticket'}
                  onChange={() => setForm(prev => ({ ...prev, pos_mode: 'ticket' }))}
                  className={styles.posModeRadio}
                />
                <span>
                  <strong>Ticket térmico (58mm)</strong>
                  <small>Para tiendas y retail</small>
                </span>
              </label>
              <label className={`${styles.posModeOption} ${form.pos_mode === 'invoice' ? styles.posModeOptionActive : ''}`}>
                {/* ui-ok: radio nativo dentro de la opción-tarjeta */}
                <input
                  type="radio"
                  name="pos_mode"
                  value="invoice"
                  checked={form.pos_mode === 'invoice'}
                  onChange={() => setForm(prev => ({ ...prev, pos_mode: 'invoice' }))}
                  className={styles.posModeRadio}
                />
                <span>
                  <strong>Factura de servicio (Carta)</strong>
                  <small>Para talleres, clínicas, gestorías</small>
                </span>
              </label>
            </div>
          </div>
          <div className={styles.formDivider} data-ajuste="cotizacion" />
          <div className={styles.fieldGroup}>
            <label className={styles.label} htmlFor="quotation_footer">Condiciones de cotización</label>
            {/* ui-ok: textarea con las clases del módulo (no hay Campo multilínea con este alto) */}
            <textarea
              id="quotation_footer"
              className={styles.textarea}
              value={form.quotation_footer}
              onChange={set('quotation_footer')}
              placeholder="Ej: Precios válidos por 3 días. Forma de pago: transferencia o efectivo."
            />
          </div>
          {guardarPropio}
        </div>
      </div>
    )
  }

  if (parte === 'vitrina') {
    return (
      <div className={styles.configSection}>
        <div className={styles.sectionsGrid}>
          {/* ── Textos del catálogo público. catalog_desc solo se escribía en el wizard de /registro; catalog_title no tenía form. ── */}
          <div className={styles.formCard} data-ajuste="vitrina">
            <h3 className={styles.formCardTitle}>
              <Store size={16} aria-hidden="true" />
              Catálogo público
            </h3>

            <div className={styles.formFields}>
              <Input
                label="Título del catálogo"
                value={form.catalog_title}
                onChange={set('catalog_title')}
                placeholder={form.name || 'Mi Negocio'}
                hint="Opcional — si lo dejas vacío, se usa el nombre del negocio"
              />

              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor="catalog_desc">Descripción del catálogo</label>
                {/* ui-ok: textarea con las clases del módulo */}
                <textarea
                  id="catalog_desc"
                  className={styles.textarea}
                  value={form.catalog_desc}
                  onChange={set('catalog_desc')}
                  placeholder="Ej: Encuentra de todo en un solo lugar: víveres, limpieza, charcutería y más."
                />
                <p className={styles.logoDropHint}>
                  Si la dejas vacía, tus clientes ven un texto genérico según tu rubro.
                </p>
              </div>

              <div className={styles.toggleRow}>
                <div>
                  <p className={styles.toggleLabel}>Mostrar descripción en el catálogo</p>
                  <p className={styles.toggleHint}>Apágalo si prefieres solo tu portada, sin texto encima</p>
                </div>
                {/* ui-ok: interruptor del módulo (toggleBtn), mismo control que el resto de Configuración */}
                <button
                  type="button"
                  className={`${styles.toggleBtn} ${form.catalog_desc_enabled ? styles.toggleBtnOn : ''}`}
                  onClick={() => setForm(prev => ({ ...prev, catalog_desc_enabled: !prev.catalog_desc_enabled }))}
                  aria-pressed={form.catalog_desc_enabled}
                  aria-label={form.catalog_desc_enabled ? 'Ocultar descripción del catálogo' : 'Mostrar descripción del catálogo'}
                >
                  <span className={`${styles.toggleKnob} ${form.catalog_desc_enabled ? styles.toggleKnobOn : ''}`} />
                </button>
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor="catalog-currency">
                  Moneda visible en el catálogo
                </label>
                {/* ui-ok: select con las clases del módulo */}
                <select
                  id="catalog-currency"
                  className={styles.select}
                  value={form.catalog_default_currency}
                  onChange={(e) => setForm(prev => ({
                    ...prev,
                    catalog_default_currency: e.target.value as EmpresaForm['catalog_default_currency'],
                  }))}
                >
                  <option value="usd">Solo divisas ($)</option>
                  <option value="bs">Solo Bolívares (Bs.)</option>
                  <option value="both">Ambas ($ y Bs.)</option>
                </select>
                <p className={styles.toggleHint}>
                  Aplica al catálogo público y al mensaje de WhatsApp. No afecta el POS ni tus tickets.
                </p>
              </div>
            </div>
          </div>

          <div className={styles.formCard} data-ajuste="horario">
            <h3 className={styles.formCardTitle}>
              <Store size={16} aria-hidden="true" />
              Redes y horario
            </h3>
            <div className={styles.formFields}>
              <Input
                label="Instagram (opcional)"
                value={form.catalog_instagram}
                onChange={set('catalog_instagram')}
                placeholder="@mitienda o mitienda"
                hint="Solo el nombre de usuario, sin @"
              />

              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor="catalog_hours">Horario de atención</label>
                {/* ui-ok: textarea con las clases del módulo */}
                <textarea
                  id="catalog_hours"
                  className={styles.textarea}
                  value={form.catalog_hours}
                  onChange={set('catalog_hours')}
                  placeholder="Lun-Vie 08:00-18:00 · Sab 09:00-14:00 · Dom Cerrado"
                />
                <p className={styles.logoDropHint}>Texto libre. Tus clientes lo verán en la info del catálogo.</p>
              </div>
            </div>
            {guardarPropio}
          </div>

          {horarioSemanal && (
            <div className={styles.sectionSpan2}>
              <HorarioSemanal ayuda="Hora de Caracas. Con este horario tu catálogo muestra si estás abierto o cerrado; sin tramos en ningún día no se muestra estado. Un día sin tramos aparece como cerrado." />
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className={styles.configSection}>
      <div className={styles.sectionsGrid}>
        {/* ── Logo ÚNICO: el mismo del catálogo, la carta, los tickets y los reportes ── */}
        <div className={styles.formCard} data-ajuste="logo">
          <h3 className={styles.formCardTitle}>
            <Upload size={16} aria-hidden="true" />
            Logo del negocio
          </h3>
          <p className={styles.formCardHint}>Es el único logo del sistema: lo usan el catálogo, la carta, los tickets y los reportes. Se guarda al subirlo.</p>

          <div className={styles.logoArea}>
            <ImageField
              label="Logo del negocio"
              hideLabel
              value={logoPath}
              onChange={saveLogo}
              uploadType="logo"
              removable
              layout="inline"
              boxClassName={styles.logoPreview}
              alt="Logo del negocio"
              emptyContent={form.name.slice(0, 2).toUpperCase() || 'AP'}
            />
          </div>
        </div>

        {/* ── Contacto ÚNICO: el teléfono es también el WhatsApp del negocio ── */}
        <div className={styles.formCard} data-ajuste="contacto">
          <h3 className={styles.formCardTitle}>
            <Phone size={16} aria-hidden="true" />
            Contacto
          </h3>
          <div className={styles.formFields}>
            <Input label="Teléfono / WhatsApp del negocio" value={form.phone} onChange={set('phone')} placeholder="0412-0000000" inputMode="tel"
              hint={form.phone.trim() ? 'Es el WhatsApp de tus pedidos. En Medios de cobro › Pago Móvil puedes usar este mismo número.' : 'Sin teléfono, los pedidos del catálogo no abren tu WhatsApp: el cliente deja su número y tú lo contactas.'} />
            <Input label="Correo" type="email" value={form.email} onChange={set('email')} placeholder="info@empresa.com" hint="Opcional" />
          </div>
        </div>

        {/* ── Datos empresariales ── */}
        <div className={`${styles.formCard} ${styles.sectionSpan2}`} data-ajuste="datos">
          <h3 className={styles.formCardTitle}>
            <Building2 size={16} aria-hidden="true" />
            Información empresarial
          </h3>

          <div className={styles.formFields}>
            <Input label="Nombre del negocio *" value={form.name}       onChange={set('name')}       placeholder="Mi Empresa C.A." />
            <div className={styles.fieldRow}>
              <Input label="Razón social"         value={form.legal_name} onChange={set('legal_name')} placeholder="Mi Empresa C.A." hint="Opcional" />
              <Input label="RIF"                  value={form.rif}        onChange={set('rif')}        placeholder="J-00000000-0"    hint="Opcional" />
            </div>
            <Input label="Dirección" value={form.address} onChange={set('address')} placeholder="Av. Principal, Local 1" hint="Opcional" />
            <div className={styles.fieldRow}>
              <Input label="Ciudad" value={form.city}  onChange={set('city')}  placeholder="Caracas" hint="Opcional" />
              <Input label="Estado" value={form.state} onChange={set('state')} placeholder="Miranda" hint="Opcional" />
            </div>
          </div>
          {guardarPropio}
        </div>
      </div>
    </div>
  )
}
