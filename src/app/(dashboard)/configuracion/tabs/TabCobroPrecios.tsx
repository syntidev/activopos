'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Campo } from '@/components/ui/Campo'
import { useToast } from '@/components/ui/Toast'
import type { CobroPatch, CobroPrecios, CollectIn } from '@/lib/cobro-precios'
import { esMetodoUsd } from '@/lib/payment-currency'
import styles from '../configuracion.module.css'
import { useGuardadoSeccion } from '../guardado'
import own from './TabCobroPrecios.module.css'

/** 'precios' = Vender y cobrar › Precios y divisa; 'plantilla' = Catálogo y carta › Plantilla del catálogo. Mismo endpoint. */
export type ParteCobro = 'precios' | 'plantilla'

interface Props { businessId: number; parte?: ParteCobro }

interface MethodRow { id: number; name: string; type: string; currency: string; is_financing: boolean }
interface Preview { name: string; full_usd: number; divisa_usd: number | null }
const TEMPLATE_LABEL = { generic: 'Clásica', premium: 'Premium', carta: 'Carta' } as const

interface Loaded { config: CobroPrecios; methods: MethodRow[]; preview: Preview | null; rate: number; carta_available: boolean }

const COLLECT_OPTIONS: Array<{ key: CollectIn; label: string }> = [
  { key: 'both', label: 'Bs y $' },
  { key: 'bs',   label: 'Solo Bs' },
  { key: 'usd',  label: 'Solo $' },
]

/** Mismo tope que src/lib/pedido-vence.ts (VENCE_HORAS_MAX); el servidor lo valida igual con Zod. */
const VENCE_MAX = 720

const fmtUsd = (n: number): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtBs  = (n: number): string => `Bs. ${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Lo que de verdad se aplicaría con el formulario actual (mismas reglas que lib/cobro-precios.readCobroEffective). */
function effectiveOf(c: CobroPrecios): { divisa: boolean; cashea: boolean } {
  return { divisa: c.divisa_enabled && c.collect_in !== 'bs', cashea: c.cashea_enabled && c.collect_in !== 'usd' }
}

function Toggle({ on, onChange, label, testId }: { on: boolean; onChange: (v: boolean) => void; label: string; testId: string }) {
  return (
    <button
      type="button"
      className={`${styles.toggleBtn} ${on ? styles.toggleBtnOn : ''}`}
      role="switch"
      aria-checked={on}
      aria-label={label}
      data-testid={testId}
      onClick={() => onChange(!on)}
    >
      <span className={`${styles.toggleKnob} ${on ? styles.toggleKnobOn : ''}`} />
    </button>
  )
}

function PreviewBox({ form, preview, rate }: { form: CobroPrecios; preview: Preview | null; rate: number }) {
  if (!preview) return <p className={own.muted}>Agrega un producto con precio para ver la vista previa.</p>
  const eff = effectiveOf(form)
  const showDivisa = eff.divisa && preview.divisa_usd !== null
  const main = showDivisa ? (preview.divisa_usd as number) : preview.full_usd
  return (
    <div className={own.preview} data-testid="cp-preview">
      <span className={own.previewLabel}>Vista previa · así se ve hoy</span>
      <span className={own.previewName}>{preview.name}</span>
      <span className={own.previewPrice}>{fmtUsd(main)}</span>
      <span className={own.previewSub}>
        {form.catalog_price_display === 'usd_total_bs' ? 'El Bs aparece solo en el total del pedido' : showDivisa ? `Pagando en bolívares: ${fmtUsd(preview.full_usd)}` : fmtBs(preview.full_usd * rate)}
      </span>
      <span className={own.previewTags}>
        {showDivisa && <span className={own.tag}>Selector Divisa / Bs</span>}
        {eff.cashea && <span className={own.tag}>Cashea</span>}
      </span>
    </div>
  )
}

export function TabCobroPrecios({ businessId: _b, parte = 'precios' }: Props) {
  const { toast } = useToast()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [form, setForm] = useState<CobroPrecios | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  // Texto libre del campo de horas: se valida antes de entrar al patch (vacío o fuera de rango no se guarda).
  const [venceTxt, setVenceTxt] = useState('')
  // % sugerido del descuento por pago en divisa: texto libre, se valida antes de entrar al patch.
  const [ddPctTxt, setDdPctTxt] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/config/cobro-precios', { cache: 'no-store' })
      const j = await res.json() as Loaded & { error?: string }
      if (!res.ok) throw new Error(j.error ?? 'No se pudo cargar')
      setLoaded(j)
      setForm(j.config)
      setVenceTxt(String(j.config.pedido_vence_horas))
      setDdPctTxt(j.config.descuento_divisa.pct != null ? String(j.config.descuento_divisa.pct) : '')
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar')
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const patch: CobroPatch = {}
  let venceValida = true
  let ddValido = true
  if (loaded && form) {
  const base = loaded.config
  if (form.collect_in !== base.collect_in) patch.collect_in = form.collect_in
  if (form.divisa_enabled !== base.divisa_enabled) patch.divisa_enabled = form.divisa_enabled
  if (form.cashea_enabled !== base.cashea_enabled) patch.cashea_enabled = form.cashea_enabled
  if (form.catalog_price_display !== base.catalog_price_display) patch.catalog_price_display = form.catalog_price_display
  if (form.template !== base.template) patch.template = form.template
  if (JSON.stringify([...form.divisa_method_ids].sort()) !== JSON.stringify([...base.divisa_method_ids].sort())) patch.divisa_method_ids = form.divisa_method_ids
  venceValida = /^\d{1,3}$/.test(venceTxt.trim()) && Number(venceTxt) <= VENCE_MAX
  const venceHoras = venceValida ? Number(venceTxt) : null
  if (venceHoras !== null && venceHoras !== base.pedido_vence_horas) patch.pedido_vence_horas = venceHoras
  const ddPct = /^\d{1,2}(\.\d{1,2})?$/.test(ddPctTxt.trim()) && Number(ddPctTxt) >= 1 && Number(ddPctTxt) <= 90 ? Number(ddPctTxt) : null
  ddValido = !form.descuento_divisa.activo || ddPct !== null
  if (ddValido && (form.descuento_divisa.activo !== base.descuento_divisa.activo || (ddPct ?? null) !== base.descuento_divisa.pct)) {
    patch.descuento_divisa = { activo: form.descuento_divisa.activo, pct: ddPct ?? (ddPctTxt.trim() === '' ? null : base.descuento_divisa.pct) }
  }
  }
  // Cada parte guarda solo sus claves: la plantilla vive en Catálogo y carta, el resto en Precios y divisa.
  if (parte === 'plantilla') { for (const k of Object.keys(patch) as Array<keyof CobroPatch>) if (k !== 'template') delete patch[k] }
  else delete patch.template
  // Un texto inválido también cuenta como cambio pendiente: la barra aparece, deshabilitada, con «Revisa los campos marcados».
  const dirty = Object.keys(patch).length > 0 || (parte === 'precios' && (!venceValida || !ddValido))

  const save = async (): Promise<boolean> => {
    setSaving(true)
    try {
      const res = await fetch('/api/config/cobro-precios', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      })
      const j = await res.json() as { error?: string }
      if (!res.ok) throw new Error(j.error ?? 'No se pudo guardar')
      toast(parte === 'plantilla' ? 'Plantilla guardada' : 'Precios y divisa guardado', 'success')
      await load()
      return true
    } catch (e) {
      toast(e instanceof Error ? e.message : 'No se pudo guardar', 'error')
      return false
    } finally {
      setSaving(false)
    }
  }
  const enBarra = useGuardadoSeccion(`cobro-${parte}`, dirty, save, venceValida && ddValido)

  if (error) return <p role="alert">{error}</p>
  if (!loaded || !form) return <p className={own.muted}>Cargando…</p>

  const set = (p: Partial<CobroPrecios>): void => setForm({ ...form, ...p })
  const toggleMethod = (id: number): void => set({
    divisa_method_ids: form.divisa_method_ids.includes(id) ? form.divisa_method_ids.filter(x => x !== id) : [...form.divisa_method_ids, id],
  })

  // Solo métodos en dólares: un método en Bs nunca cuenta como divisa (esMetodoDivisa lo ignora), así que no se ofrece.
  const divisaMethods = loaded.methods.filter(m => !m.is_financing && esMetodoUsd(m))
  const guardarPropio = !enBarra && (
    <div className={styles.saveRow}>
      <Button variant="primary" onClick={() => { void save() }} loading={saving} disabled={!dirty || !venceValida || !ddValido}>Guardar cambios</Button>
    </div>
  )

  if (parte === 'plantilla') {
    return (
      <div data-testid="tab-plantilla">
        <section className={styles.formCard} data-ajuste="plantilla">
          <h3 className={styles.formCardTitle}>Plantilla del catálogo</h3>
          <p className={styles.formCardHint}>El diseño que ven tus clientes. «Premium» muestra el selector de moneda y la ficha completa.</p>
          <div className={own.options} role="radiogroup" aria-label="Plantilla del catálogo">
            {(['generic', 'premium', 'carta'] as const).filter(t => t !== 'carta' || loaded.carta_available).map(t => (
              <button key={t} type="button" role="radio" aria-checked={form.template === t} className={own.option}
                data-testid={`cp-template-${t}`} onClick={() => set({ template: t })}>{TEMPLATE_LABEL[t]}</button>
            ))}
          </div>
        </section>
        {guardarPropio}
      </div>
    )
  }
  const eff = effectiveOf(form)

  return (
    <div data-testid="tab-cobro-precios">
      <p className={styles.formCardHint}>Aquí decides cómo cobra tu negocio. Los cambios se aplican al catálogo, la ficha, el carrito y el POS.</p>
      <div className={styles.sectionsGrid}>
      {/* 1. Moneda */}
      <section className={styles.formCard} data-ajuste="cp-moneda">
        <h3 className={styles.formCardTitle}>1. Moneda</h3>
        <div className={styles.toggleRow}>
          <div>
            <p className={styles.toggleLabel}>Precios en</p>
            <p className={styles.toggleHint}>Los precios se fijan en dólares ($); el catálogo siempre muestra el equivalente en Bs.</p>
          </div>
          <span className={own.tag}>$ (USD)</span>
        </div>
        <div>
          <p className={styles.toggleLabel}>Cobras en</p>
          <p className={styles.toggleHint}>Solo Bs: sin precio Divisa. Solo $: sin formas de pago en Bs ni Cashea. Los precios siguen mostrando $ y Bs (salvo con «Precios en dólares, total en Bs»).</p>
          <div className={own.options} role="radiogroup" aria-label="Cobras en">
            {COLLECT_OPTIONS.map(o => (
              <button key={o.key} type="button" role="radio" aria-checked={form.collect_in === o.key} className={own.option}
                data-testid={`cp-collect-${o.key}`} onClick={() => set({ collect_in: o.key })}>{o.label}</button>
            ))}
          </div>
        </div>
        <div className={styles.toggleRow}>
          <div>
            <p className={styles.toggleLabel}>Precios en dólares, total en Bs</p>
            <p className={styles.toggleHint}>Encendido: carta y catálogo muestran cada producto solo en $. El carrito, el checkout y el mensaje de WhatsApp muestran el total en $ y en Bs, y la carta deja visible la tasa BCV del día. El POS y la caja no cambian.</p>
          </div>
          <Toggle on={form.catalog_price_display === 'usd_total_bs'} onChange={v => set({ catalog_price_display: v ? 'usd_total_bs' : 'both' })} label="Precios en dólares, total en Bs" testId="cp-precio-solo-usd" />
        </div>
        <PreviewBox form={form} preview={loaded.preview} rate={loaded.rate} />
      </section>

      {/* 2. Precio Divisa */}
      <section className={styles.formCard} data-ajuste="cp-divisa">
        <h3 className={styles.formCardTitle}>2. Precio Divisa</h3>
        <div className={styles.toggleRow}>
          <div>
            <p className={styles.toggleLabel}>Ofrecer precio Divisa</p>
            <p className={styles.toggleHint}>Apagado: un solo precio (el normal) en catálogo, ficha y POS, sin selector.</p>
          </div>
          <Toggle on={form.divisa_enabled} onChange={v => set({ divisa_enabled: v })} label="Ofrecer precio Divisa" testId="cp-divisa" />
        </div>
        {form.collect_in === 'bs' && <p className={own.muted}>Con «Cobras en: Solo Bs» el precio Divisa queda desactivado.</p>}
      </section>

      {/* 3. Cashea */}
      <section className={styles.formCard} data-ajuste="cp-cashea">
        <h3 className={styles.formCardTitle}>3. Cashea / financiamiento</h3>
        <div className={styles.toggleRow}>
          <div>
            <p className={styles.toggleLabel}>Ofrecer Cashea</p>
            <p className={styles.toggleHint}>Apagado: ningún logo, chip, línea ni opción Cashea, aunque el producto lo tenga encendido.</p>
          </div>
          <Toggle on={form.cashea_enabled} onChange={v => set({ cashea_enabled: v })} label="Ofrecer Cashea" testId="cp-cashea" />
        </div>
        {form.collect_in === 'usd' && <p className={own.muted}>Con «Cobras en: Solo $» Cashea queda desactivado.</p>}
      </section>

      {/* 4. Métodos Divisa */}
      <section className={styles.formCard} data-ajuste="cp-metodos">
        <h3 className={styles.formCardTitle}>4. Métodos Divisa</h3>
        <p className={styles.formCardHint}>Los medios de pago en dólares que cuentan como Divisa: aparecen como «Paga con» junto al precio Divisa y son los que activan el descuento por pago en divisa en el cobro. Solo se listan métodos en $.</p>
        {divisaMethods.length === 0 ? (
          <p className={own.muted}>No hay medios de cobro activos en dólares. Créalos (o marca su moneda en $) en «Medios de cobro».</p>
        ) : (
          <ul className={own.methods} aria-label="Métodos Divisa" data-testid="cp-metodos-divisa">
            {divisaMethods.map(m => (
              <li key={m.id}>
                <label className={own.method}>
                  <input type="checkbox" checked={form.divisa_method_ids.includes(m.id)} onChange={() => toggleMethod(m.id)} disabled={!eff.divisa && !form.descuento_divisa.activo} />
                  {m.name}
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 5. Pedidos web sin pago */}
      <section className={styles.formCard} data-ajuste="cp-vence">
        <h3 className={styles.formCardTitle}>5. Pedidos web sin pago</h3>
        <Campo
          label="Los pedidos web sin pago se cancelan solos a las __ horas (0 = nunca)"
          hint={`Un pedido del catálogo o la carta aparta inventario al crearse. Si nadie lo cobra ni lo cancela en ese plazo, se cancela solo como «Vencido sin pago» y libera esa reserva. 0 = nunca se cancela solo. Máximo ${VENCE_MAX} horas (30 días).`}
          error={venceValida ? undefined : `Escribe un número entero de 0 a ${VENCE_MAX}.`}
          type="number"
          inputMode="numeric"
          min={0}
          max={VENCE_MAX}
          step={1}
          value={venceTxt}
          onChange={e => setVenceTxt(e.target.value)}
          data-testid="cp-pedido-vence-horas"
        />
      </section>

      {/* 7. Descuento por pago en divisa (en el cobro del POS) */}
      <section className={styles.formCard} data-testid="cp-descuento-divisa" data-ajuste="cp-descuento">
        <h3 className={styles.formCardTitle}>6. Descuento por pago en divisa</h3>
        <div className={styles.toggleRow}>
          <div>
            <p className={styles.toggleLabel}>Ofrecer descuento al pagar en divisa real</p>
            <p className={styles.toggleHint}>En el cobro del POS, al elegir un método Divisa (los marcados en el punto 4) aparece una línea discreta «Pago en divisa · descuento %» con el porcentaje sugerido. Es opcional: nunca impide cobrar. No cambia los precios.</p>
          </div>
          <Toggle on={form.descuento_divisa.activo} onChange={v => set({ descuento_divisa: { ...form.descuento_divisa, activo: v } })} label="Ofrecer descuento por pago en divisa" testId="cp-dd-activo" />
        </div>
        <Campo
          label="Porcentaje sugerido (1–90 %)"
          hint="Hasta este % el cajero lo aplica sin PIN. Por encima, pide PIN (como cualquier descuento). En pago mixto el % se aplica solo a la parte pagada en divisa."
          error={ddValido ? undefined : 'Escribe un porcentaje de 1 a 90.'}
          type="number"
          inputMode="decimal"
          min={1}
          max={90}
          step={1}
          value={ddPctTxt}
          onChange={e => setDdPctTxt(e.target.value)}
          data-testid="cp-dd-pct"
        />
        {form.descuento_divisa.activo && form.divisa_method_ids.length === 0 && (
          <p className={own.muted}>Sin métodos marcados en el punto 4 cuentan como divisa Zelle, Binance y USDT.</p>
        )}
      </section>

      </div>
      {guardarPropio}
    </div>
  )
}
