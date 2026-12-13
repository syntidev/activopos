'use client'

import { useState, useRef, useEffect, type ReactNode } from 'react'
import { ImageOff } from 'lucide-react'
import { CatalogHeader } from '../catalogo-premium/[slug]/CatalogHeader'
import { CatalogFooter } from '../catalogo-premium/[slug]/CatalogFooter'
import styles from './kit200k.module.css'
import { franelaKey, type FranelaCorte } from '@/lib/kit-config'
import { useHeaderSolid } from '@/components/catalog/useHeaderSolid'
import MarcaAgua from '@/components/evento/MarcaAgua'
import { PrecioDual } from '../catalogo-premium/[slug]/PrecioDual'

const TALLAS_ROPA = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL'] as const
const TALLAS_NINOS = ['4', '6', '8', '10', '12', '14'] as const
// Mismo patrón que createReservaBatchSchema (src/lib/reservas.ts) -- validación
// visual aquí, la real (fuente de verdad) es la del servidor.
const CEDULA_RE = /^[VEve]-\d{6,9}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// Mismo tope que MAX_KITS_PER_PEDIDO en lib/reservas.ts (el servidor lo vuelve
// a validar, esto es solo el límite visual del botón "+ Agregar otro kit").
const MAX_KITS = 20

interface Extra {
  nombre: string
  cantidad: number
  talla: string | null
  product_id: number | null
  variant_id: number | null
}

interface FranelaProduct {
  productId: number
  variants: { id: number; valor: string }[]
  imagen:    string | null
}

interface KitComponente {
  id:     number
  nombre: string
  imagen: string | null
}

/* Imagen real del producto o, si no tiene, un placeholder neutro del mismo
   tamaño (misma clase): nunca una imagen rota. */
function ImgOrPlaceholder({ src, alt, className }: { src: string | null; alt: string; className: string }) {
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} className={className} />
  }
  return (
    <div className={`${className} ${styles.imgPlaceholder}`} role="img" aria-label={alt}>
      <ImageOff size={28} strokeWidth={1.5} aria-hidden="true" />
    </div>
  )
}

interface KitConfig {
  maillotTalla: string
  /** Nombre del corte de franela (config): Dama, Caballero… */
  franelaCorte: string
  franelaTalla: string
}

/** Precio unitario en USD de cada franela suelta (de la DB) y tasa BCV vigente: el Bs sale de usd × tasa, nunca escrito a mano. */
interface Precios { damas: number | null; caballeros: number | null; ninos: number | null }

interface Props {
  precios:          Precios
  tasa:             number
  /** Cortes de franela del kit con sus tallas (kit200k_config.franela_cortes). */
  cortes: FranelaCorte[]
  slug:             string
  /** Token de vista previa (kit apagado; es VISTA_PREVIA_PARAM de lib/evento-preview, que no se importa aquí por usar crypto): el POST de la reserva lo lleva para que la API lo deje pasar y marque la prueba. */
  vp?:              string
  kitId:            number
  kitImage:         string | null
  badgeHero:        string
  showKitLink:      boolean
  componentes:      KitComponente[]
  businessName:     string
  businessLogo:     string | null
  businessCity:     string | null
  catalogDesc:      string | null
  rif:              string | null
  address:          string | null
  location:         string
  waPhone:          string
  phone:            string | null
  catalogInstagram: string | null
  catalogHours:     string | null
  franelaDamas:      FranelaProduct | null
  franelaCaballeros: FranelaProduct | null
  franelaNinos:      FranelaProduct | null
  /** Cuadros de patrocinio del sitio del evento, antes del pie. Solo presentación. */
  patrocinio?:       ReactNode
  /** Tema 200K: encabezado y pie del sitio del evento en lugar de los del catálogo de OnBike (solo presentación). */
  marco?:            { encabezado: ReactNode; pie: ReactNode }
}

function TallaChips({
  tallas,
  value,
  onChange,
}: {
  tallas: readonly string[]
  value: string
  onChange: (v: string) => void
}) {
  return (
    <div className={styles.tallaGrid}>
      {tallas.map(t => (
        <button
          key={t}
          type="button"
          className={`${styles.tallaChip} ${value === t ? styles.tallaChipActive : ''}`}
          aria-pressed={value === t}
          onClick={() => onChange(t)}
        >
          {t}
        </button>
      ))}
    </div>
  )
}

function Stepper({ value, onChange, max = 20 }: { value: number; onChange: (v: number) => void; max?: number }) {
  return (
    <div className={styles.stepperRow}>
      <button type="button" className={styles.stepBtn} aria-label="Disminuir cantidad" onClick={() => onChange(Math.max(1, value - 1))}>−</button>
      <span className={styles.stepValue}>{value}</span>
      <button type="button" className={styles.stepBtn} aria-label="Aumentar cantidad" onClick={() => onChange(Math.min(max, value + 1))}>+</button>
    </div>
  )
}

/** Precio dual USD + Bs con el mismo componente del carrito del catálogo. Sin precio cargado = "Consultar precio". */
function PrecioUnidad({ usd, tasa }: { usd: number | null; tasa: number }) {
  return <PrecioDual variant="carta" size="row" priceUsd={usd ?? 0} priceBs={usd !== null && tasa > 0 ? usd * tasa : null} />
}

export function Kit200KForm({
  precios, tasa, slug, vp, kitId, kitImage, badgeHero, cortes, showKitLink, componentes, businessName, businessLogo, businessCity,
  catalogDesc, rif, address, location, waPhone, phone, catalogInstagram, catalogHours,
  franelaDamas, franelaCaballeros, franelaNinos, patrocinio, marco,
}: Props) {
  const headerRef = useRef<HTMLElement>(null)
  const isScrolled = useHeaderSolid(headerRef, false) // sin hero: sólido desde el primer píxel

  // Patrón "boletos de avión": cada kit es su propio bloque en la página
  // principal (sección 2), con botón "+ Agregar otro kit" debajo del
  // último y "Quitar" individual en cada uno (si hay más de 1). El wizard
  // NUNCA arma este estado -- solo lo lee (Paso 2 es resumen de lectura).
  const nuevoKit = (): KitConfig => ({ maillotTalla: 'L', franelaCorte: cortes[0].nombre, franelaTalla: cortes[0].tallas[0] })
  const [kits, setKits] = useState<KitConfig[]>(() => [nuevoKit()])

  const addKit = () => {
    setKits(prev => (prev.length >= MAX_KITS ? prev : [...prev, nuevoKit()]))
  }
  const removeKit = (idx: number) => {
    setKits(prev => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)))
  }
  const updateKit = (idx: number, patch: Partial<KitConfig>) => {
    setKits(prev => prev.map((k, i) => (i === idx ? { ...k, ...patch } : k)))
  }

  // Franelas sueltas (Damas/Caballeros/Niños) -- del PEDIDO, no de un kit en
  // particular. "Maillot extra" se eliminó por completo (corrección de
  // alcance: nunca debió estar, lo único suelto son franelas).
  const [damasTalla, setDamasTalla] = useState('XS')
  const [damasQty, setDamasQty] = useState(1)
  const [caballerosTalla, setCaballerosTalla] = useState('M')
  const [caballerosQty, setCaballerosQty] = useState(1)
  const [ninosTalla, setNinosTalla] = useState('10')
  const [ninosQty, setNinosQty] = useState(1)

  const [extras, setExtras] = useState<Extra[]>([])
  // Feedback visual del botón "Agregar" -- key de la categoría en vez de un
  // solo boolean porque hay 3 botones independientes (Damas/Caballeros/Niños).
  const [justAdded, setJustAdded] = useState<string | null>(null)
  const justAddedTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (justAddedTimeout.current) clearTimeout(justAddedTimeout.current) }, [])

  const [clienteNombre, setClienteNombre] = useState('')
  const [clienteTelefono, setClienteTelefono] = useState('')
  const [clienteCedula, setClienteCedula] = useState('')
  const [clienteCorreo, setClienteCorreo] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [tickets, setTickets] = useState<string[] | null>(null)
  // Asistente de 3 pasos (mismo patrón visual que el checkout del catálogo
  // general: Contacto -> revisión -> confirmar). Contenido propio: Kit 200K
  // es preventa, sin entrega ni cobro ("pagas al retirar"), así que los
  // pasos 2/3 no son Entrega/Pago -- son Revisar tu kit / Confirmar.
  const [checkoutStep, setCheckoutStep] = useState<1 | 2 | 3>(1)

  const removeExtra = (idx: number) => {
    setExtras(prev => prev.filter((_, i) => i !== idx))
  }
  // product_id/variant_id referencian el catálogo real (Product/ProductVariant
  // del Kit 200K) -- nunca un string suelto. franela null (producto no
  // seedeado/desactivado) => no hay nada real que referenciar, no agrega.
  const handleAddExtra = (key: string, nombre: string, cantidad: number, talla: string, franela: FranelaProduct | null) => {
    if (!franela) return
    const variantId = franela.variants.find(v => v.valor === talla)?.id ?? null
    setExtras(prev => [...prev, { nombre, cantidad, talla, product_id: franela.productId, variant_id: variantId }])
    setJustAdded(key)
    if (justAddedTimeout.current) clearTimeout(justAddedTimeout.current)
    justAddedTimeout.current = setTimeout(() => setJustAdded(null), 1200)
  }

  // "Resumen" para habilitar la entrada al wizard: kits.length nunca baja de
  // 1 (removeKit se niega a dejarlo en 0), así que hoy esto siempre es true
  // -- se deja explícito por si ese mínimo cambia, no un no-op disfrazado.
  const hasItems = kits.length > 0 || extras.length > 0
  const precioPorProducto = new Map<number, number | null>([
    [franelaDamas?.productId ?? -1, precios.damas], [franelaCaballeros?.productId ?? -2, precios.caballeros], [franelaNinos?.productId ?? -3, precios.ninos],
  ])
  const extrasUsd = extras.reduce((t, e) => t + e.cantidad * (e.product_id !== null ? precioPorProducto.get(e.product_id) ?? 0 : 0), 0)
  const totalExtras = extrasUsd > 0 && (
    <div className={styles.summaryRow} data-testid="resumen-extras-total">
      <span>Franelas extra</span>
      <span className={styles.summaryRowRight}><PrecioUnidad usd={extrasUsd} tasa={tasa} /></span>
    </div>
  )
  const extrasTotalQty = extras.reduce((n, e) => n + e.cantidad, 0)

  const handleSubmit = async () => {
    if (!clienteNombre.trim() || !clienteTelefono.trim() || !CEDULA_RE.test(clienteCedula.trim()) || !EMAIL_RE.test(clienteCorreo.trim()) || submitting) return
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch(`/api/public/reservas/${slug}${vp ? `?vp=${encodeURIComponent(vp)}` : ''}`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cliente_nombre:   clienteNombre.trim(),
          cliente_telefono: clienteTelefono.trim(),
          cliente_cedula:   clienteCedula.trim(),
          cliente_correo:   clienteCorreo.trim(),
          kit_id:           kitId,
          kits: kits.map(k => ({ componentes_tallas: { maillot: k.maillotTalla, [franelaKey(k.franelaCorte)]: k.franelaTalla } })),
          extras,
        }),
      })
      const data: { ok: boolean; reservas?: { ticket_number: string }[]; error?: string } = await res.json()
      if (!res.ok || !data.ok || !data.reservas?.length) {
        setError(data.error ?? 'No se pudo confirmar la reserva. Intenta de nuevo.')
        return
      }
      setTickets(data.reservas.map(r => r.ticket_number))
    } catch {
      setError('Error de conexión. Intenta de nuevo.')
    } finally {
      setSubmitting(false)
    }
  }

  if (tickets) {
    const esGrupo = tickets.length > 1
    return (
      <div className={marco ? `${styles.page} ${styles.v200}` : styles.page}>
        {marco && <MarcaAgua />}
        <div className={styles.confirmWrap}>
          <div className={styles.confirmCard}>
            <div className={`${styles.disp} ${styles.confirmTitulo}`}>
              {esGrupo ? `¡${tickets.length} reservas confirmadas!` : '¡Reserva confirmada!'}
            </div>
            {tickets.map(t => (
              <p key={t} className={styles.confirmTicket}>{t}</p>
            ))}
            <p className={styles.confirmNota}>
              Recibirás tu{esGrupo ? 's' : ''} número{esGrupo ? 's' : ''} de ticket por WhatsApp. Preséntalo{esGrupo ? 's' : ''} al retirar tu{esGrupo ? 's' : ''} kit{esGrupo ? 's' : ''}.
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={marco ? `${styles.page} ${styles.v200}` : styles.page}>
      {marco && <MarcaAgua />}
      {marco?.encabezado}
      {/* Header real del catálogo (compartido con /catalogo-premium/onbike) --
          showIconCluster=false: esta página no tiene búsqueda de productos ni
          carrito (no es CatalogoGrid), mostrar esos botones sería un botón sin
          función real. */}
      {!marco && <CatalogHeader
        ref={headerRef}
        slug={slug}
        businessName={businessName}
        businessLogo={businessLogo}
        businessCity={businessCity}
        isScrolled={isScrolled}
        showIconCluster={false}
        showKitLink={showKitLink}
      />}

      {/* 1. Apertura: en el sitio del evento = sección "Kit oficial 2027" del mockup (imagen + título + componentes reales + botones). */}
      {marco ? (
        <section className={styles.kitHero} data-testid="kit-hero">
          <ImgOrPlaceholder src={kitImage} alt="Kit oficial 2027" className={styles.kitHeroImg} />
          <div className={styles.kitHeroTexto}>
            {badgeHero && <div className={styles.heroBadge}>{badgeHero}</div>}
            <h1 className={`${styles.disp} ${styles.kitHeroTitulo}`}>Kit oficial 2027</h1>
            <p className={styles.kitHeroBajada}>
              Reserva ahora: la fábrica arma el pedido con el número exacto de reservas confirmadas.
            </p>
            <ul className={styles.kitHeroLista}>
              {componentes.map(c => (
                <li key={c.id} className={styles.kitHeroFila}>
                  <span>{c.nombre}</span>
                  <span className={styles.kitHeroIncluido}>Incluido</span>
                </li>
              ))}
            </ul>
            <div className={styles.kitHeroAcciones}>
              <button type="button" className={styles.btnPrimary} disabled={!hasItems} onClick={() => document.getElementById('reserva')?.scrollIntoView({ behavior: 'smooth' })}>
                Reservar mi kit
              </button>
              <button type="button" className={styles.btnContorno} onClick={() => document.getElementById('tallas')?.scrollIntoView({ behavior: 'smooth' })}>
                Ver tallas
              </button>
            </div>
          </div>
        </section>
      ) : (
        <>
        <div className={styles.hero}>
          <ImgOrPlaceholder src={kitImage} alt="Kit Oficial 200K" className={styles.heroImg} />
          <div className={styles.heroScrim} aria-hidden="true" />
          <div className={styles.heroContent}>
            {badgeHero && <div className={styles.heroBadge}>{badgeHero}</div>}
            <div className={`${styles.disp} ${styles.heroTitle}`}>Kit Oficial 200K</div>
            <div className={styles.heroDesc}>
              Maillot + Medias oficiales del evento. Reserva ahora — la fábrica
              arma el pedido con el número exacto de reservas confirmadas.
            </div>
            <button
              type="button"
              className={styles.btnPrimary}
              disabled={!hasItems}
              onClick={() => document.getElementById('reserva')?.scrollIntoView({ behavior: 'smooth' })}
            >
              Reservar mi kit
            </button>
          </div>
        </div>

        </>
      )}

      {/* 2. Kit 200K -- composición fija (Maillot+Franela+Medias+Medalla,
          Corrección 2: nunca dos opciones). "Más de un kit" es cantidad de
          reservas, cada una con su propia talla -- patrón "boletos de
          avión": un bloque por kit, cada uno con Quitar (si hay más de 1),
          "+ Agregar otro kit" debajo del último. TODO se arma acá, antes de
          tocar "Reservar mi kit" -- el wizard de abajo solo lee este estado. */}
      <div className={styles.section}>
        <div className={`${styles.disp} ${styles.sectionTitle}`}>Tu Kit 200K incluye</div>
        <div className={styles.sectionSubtitle}>Pagas al retirar — esto es tu reserva</div>

        <div className={styles.grid4}>
          {componentes.map(c => (
            <div key={c.id} className={styles.compCard}>
              <ImgOrPlaceholder src={c.imagen} alt={c.nombre} className={styles.compImg} />
              <div className={styles.compBody}>
                <div className={styles.compName}>{c.nombre}</div>
                <div className={styles.compSub}>Incluido en tu kit</div>
              </div>
            </div>
          ))}
        </div>

        {kits.map((k, i) => (
          <div key={i} className={styles.kitBlock} id={i === 0 ? 'tallas' : undefined}>
            <div className={styles.kitBoardingHeader}>
              <span className={styles.kitBlockTitle}>Kit {i + 1}</span>
              {kits.length > 1 && (
                <button
                  type="button"
                  className={styles.kitBoardingRemove}
                  onClick={() => removeKit(i)}
                  aria-label={`Quitar Kit ${i + 1}`}
                >
                  Quitar
                </button>
              )}
            </div>
            <div className={styles.tallaCols}>
              <div className={styles.tallaCol}>
                <div className={styles.tallaLabel}>TALLA MAILLOT</div>
                <TallaChips tallas={TALLAS_ROPA} value={k.maillotTalla} onChange={v => updateKit(i, { maillotTalla: v })} />
              </div>
              <div className={styles.tallaCol}>
                <div className={styles.tallaLabel}>CORTE DE LA FRANELA (del kit)</div>
                <div className={styles.tallaGrid} role="radiogroup" aria-label={`Corte de la franela del Kit ${i + 1}`}>
                  {cortes.map(c => (
                    <button
                      key={c.nombre}
                      type="button"
                      role="radio"
                      aria-checked={k.franelaCorte === c.nombre}
                      data-testid={`kit-${i + 1}-corte-${franelaKey(c.nombre)}`}
                      className={`${styles.tallaChip} ${k.franelaCorte === c.nombre ? styles.tallaChipActive : ''}`}
                      onClick={() => updateKit(i, { franelaCorte: c.nombre, franelaTalla: c.tallas.includes(k.franelaTalla) ? k.franelaTalla : c.tallas[0] })}
                    >
                      {c.nombre}
                    </button>
                  ))}
                </div>
                <div className={styles.tallaLabel}>TALLA FRANELA</div>
                <TallaChips tallas={(cortes.find(c => c.nombre === k.franelaCorte) ?? cortes[0]).tallas} value={k.franelaTalla} onChange={v => updateKit(i, { franelaTalla: v })} />
              </div>
            </div>
          </div>
        ))}
        <div className={styles.tallaNote}>Cada talla es independiente — puedes combinar Maillot y Franela en tallas distintas</div>

        <div className={styles.kitAddRow}>
          {kits.length < MAX_KITS ? (
            <button type="button" className={styles.btnDark} onClick={addKit}>+ Agregar otro kit</button>
          ) : (
            <p className={styles.kitAddLimitMsg}>
              Llegaste al máximo de {MAX_KITS} kits por pedido. Para más, te recomendamos hacer un segundo pedido — escríbenos por WhatsApp.
            </p>
          )}
        </div>
      </div>

      {/* 3. Showroom */}
      <div className={styles.showroom}>
        <div className={styles.showroomBadgeWrap}>
          <span className={styles.showroomBadge}>TIENDA DENTRO DE LA TIENDA</span>
        </div>
        <div className={`${styles.disp} ${styles.sectionTitle}`}>Tu kit ya trae una franela — suma más si necesitas</div>
        <div className={styles.showroomDesc}>
          Para tu equipo, familia o acompañantes que no llevan kit completo —
          elige categoría, talla y cantidad de franelas extra.
        </div>

        <div className={styles.grid3}>
          <div className={styles.shopCard}>
            <ImgOrPlaceholder src={franelaDamas?.imagen ?? null} alt="Franela Damas" className={styles.shopImg} />
            <div className={styles.shopBody}>
              <div className={styles.shopName}>Franela Damas</div>
              <div className={styles.shopPrice}><PrecioUnidad usd={precios.damas} tasa={tasa} /></div>
              <div className={styles.tallaLabelSm}>TALLA</div>
              <TallaChips tallas={TALLAS_ROPA} value={damasTalla} onChange={setDamasTalla} />
              <div className={styles.shopFooter}>
                <Stepper value={damasQty} onChange={setDamasQty} />
                <button
                  type="button"
                  className={styles.btnDark}
                  disabled={!franelaDamas}
                  onClick={() => handleAddExtra('damas', 'Franela Damas', damasQty, damasTalla, franelaDamas)}
                >
                  {justAdded === 'damas' ? 'Agregado ✓' : 'Agregar'}
                </button>
              </div>
            </div>
          </div>

          <div className={styles.shopCard}>
            <ImgOrPlaceholder src={franelaCaballeros?.imagen ?? null} alt="Franela Caballeros" className={styles.shopImg} />
            <div className={styles.shopBody}>
              <div className={styles.shopName}>Franela Caballeros</div>
              <div className={styles.shopPrice}><PrecioUnidad usd={precios.caballeros} tasa={tasa} /></div>
              <div className={styles.tallaLabelSm}>TALLA</div>
              <TallaChips tallas={TALLAS_ROPA} value={caballerosTalla} onChange={setCaballerosTalla} />
              <div className={styles.shopFooter}>
                <Stepper value={caballerosQty} onChange={setCaballerosQty} />
                <button
                  type="button"
                  className={styles.btnDark}
                  disabled={!franelaCaballeros}
                  onClick={() => handleAddExtra('caballeros', 'Franela Caballeros', caballerosQty, caballerosTalla, franelaCaballeros)}
                >
                  {justAdded === 'caballeros' ? 'Agregado ✓' : 'Agregar'}
                </button>
              </div>
            </div>
          </div>

          <div className={styles.shopCard}>
            <ImgOrPlaceholder src={franelaNinos?.imagen ?? null} alt="Franela Niños" className={styles.shopImg} />
            <div className={styles.shopBody}>
              <div className={styles.shopName}>Franela Niños</div>
              <div className={styles.shopPrice}><PrecioUnidad usd={precios.ninos} tasa={tasa} /></div>
              <div className={styles.tallaLabelSm}>TALLA</div>
              <TallaChips tallas={TALLAS_NINOS} value={ninosTalla} onChange={setNinosTalla} />
              <div className={styles.shopFooter}>
                <Stepper value={ninosQty} onChange={setNinosQty} />
                <button
                  type="button"
                  className={styles.btnDark}
                  disabled={!franelaNinos}
                  onClick={() => handleAddExtra('ninos', 'Franela Niños', ninosQty, ninosTalla, franelaNinos)}
                >
                  {justAdded === 'ninos' ? 'Agregado ✓' : 'Agregar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Asistente de reserva — 3 pasos: Contacto / Revisar tu kit / Confirmar */}
      <div className={styles.reservaSection} id="reserva">
        <div className={styles.reservaCard}>
          <div className={styles.checkoutStepper}>
            {([
              { n: 1, label: 'Contacto' },
              { n: 2, label: 'Revisar tu kit' },
              { n: 3, label: 'Confirmar' },
            ] as { n: 1 | 2 | 3; label: string }[]).map(({ n, label }, idx) => (
              <div key={n} className={styles.stepperItem}>
                {idx > 0 && (
                  <div className={`${styles.stepperLine} ${checkoutStep > idx ? styles.stepperLineDone : ''}`} />
                )}
                <div className={styles.stepperDotWrapper}>
                  <div className={`${styles.stepperDot} ${
                    checkoutStep === n ? styles.stepperDotActive :
                    checkoutStep > n  ? styles.stepperDotDone   :
                                        styles.stepperDotPending
                  }`}>
                    {checkoutStep > n ? '✓' : n}
                  </div>
                  <span className={`${styles.stepperLabel} ${checkoutStep === n ? styles.stepperLabelActive : ''}`}>
                    {label}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Paso 1 — Contacto */}
          {checkoutStep === 1 && (
            <>
              <p className={styles.checkoutStepLabel}>Paso 1</p>
              <h3 className={`${styles.disp} ${styles.reservaTitle}`}>Contacto</h3>

              <div className={styles.reservaFormGrid}>
                <input
                  className={styles.textInput}
                  placeholder="Tu nombre"
                  value={clienteNombre}
                  onChange={e => setClienteNombre(e.target.value)}
                  maxLength={120}
                />
                <input
                  className={styles.textInput}
                  placeholder="WhatsApp"
                  value={clienteTelefono}
                  onChange={e => setClienteTelefono(e.target.value)}
                  maxLength={30}
                />
                <input
                  className={styles.textInput}
                  placeholder="Cédula (V-12345678)"
                  value={clienteCedula}
                  onChange={e => setClienteCedula(e.target.value)}
                  maxLength={15}
                />
                <input
                  className={styles.textInput}
                  type="email"
                  placeholder="Correo electrónico"
                  value={clienteCorreo}
                  onChange={e => setClienteCorreo(e.target.value)}
                  maxLength={160}
                />
              </div>
              <div className={styles.checkoutNavRow}>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  disabled={!clienteNombre.trim() || !clienteTelefono.trim() || !CEDULA_RE.test(clienteCedula.trim()) || !EMAIL_RE.test(clienteCorreo.trim())}
                  onClick={() => setCheckoutStep(2)}
                >
                  Continuar →
                </button>
              </div>
            </>
          )}

          {/* Paso 2 — Revisar tu kit: SOLO lectura de lo ya armado en la
              sección 2 de la página principal. Nunca pide tallas ni permite
              agregar/quitar kits acá -- eso vive arriba, antes de "Reservar
              mi kit". Las franelas sueltas (extras) sí se pueden quitar acá,
              son del pedido, no de un kit -- se eligen aparte en el Showroom. */}
          {checkoutStep === 2 && (
            <>
              <p className={styles.checkoutStepLabel}>Paso 2</p>
              <h3 className={`${styles.disp} ${styles.reservaTitle}`}>Revisar tu kit</h3>
              <div className={styles.reservaSummary}>
                {kits.map((k, i) => (
                  <div key={i} className={styles.summaryRow}>
                    <span>Kit {i + 1}</span>
                    <span className={styles.summaryRowRight}>Maillot {k.maillotTalla} · Franela {k.franelaCorte} {k.franelaTalla}</span>
                  </div>
                ))}

                {extras.map((e, i) => (
                  <div key={`${e.nombre}-${i}`} className={styles.summaryRow}>
                    <span>+ {e.cantidad > 1 ? `${e.cantidad} ` : ''}{e.nombre}</span>
                    <span className={styles.summaryRowRight}>
                      Talla {e.talla}
                      <button
                        type="button"
                        className={styles.summaryRemove}
                        aria-label={`Quitar ${e.nombre}`}
                        onClick={() => removeExtra(i)}
                      >
                        ×
                      </button>
                    </span>
                  </div>
                ))}
                {totalExtras}
                <div className={styles.summaryFootnote}>Precio se confirma al retirar — kit sin definir todavía</div>
              </div>
              <div className={styles.checkoutNavRow}>
                <button type="button" className={styles.btnBack} onClick={() => setCheckoutStep(1)}>
                  ← Volver
                </button>
                <button type="button" className={styles.btnPrimary} onClick={() => setCheckoutStep(3)}>
                  Continuar →
                </button>
              </div>
            </>
          )}

          {/* Paso 3 — Confirmar */}
          {checkoutStep === 3 && (
            <>
              <p className={styles.checkoutStepLabel}>Paso 3</p>
              <h3 className={`${styles.disp} ${styles.reservaTitle}`}>Confirmar reserva</h3>
              <div className={styles.reservaSummary}>
                <div className={styles.summaryRow}>
                  <span>Contacto</span>
                  <span className={styles.summaryRowRight}>{clienteNombre} · {clienteTelefono}</span>
                </div>
                {kits.map((k, i) => (
                  <div key={i} className={styles.summaryRow}>
                    <span>Kit {i + 1}</span>
                    <span className={styles.summaryRowRight}>Maillot {k.maillotTalla} · Franela {k.franelaTalla}</span>
                  </div>
                ))}
                {extras.map((e, i) => (
                  <div key={`${e.nombre}-${i}`} className={styles.summaryRow}>
                    <span>+ {e.cantidad > 1 ? `${e.cantidad} ` : ''}{e.nombre}</span>
                    <span className={styles.summaryRowRight}>Talla {e.talla}</span>
                  </div>
                ))}
                {totalExtras}
                <div className={styles.summaryFootnote}>Precio se confirma al retirar — kit sin definir todavía</div>
              </div>
              {error && <p className={styles.errorMsg} role="alert">{error}</p>}
              <div className={styles.checkoutNavRow}>
                <button type="button" className={styles.btnBack} onClick={() => setCheckoutStep(2)} disabled={submitting}>
                  ← Volver
                </button>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={handleSubmit}
                  disabled={submitting}
                >
                  {submitting ? 'Confirmando…' : 'Confirmar reserva'}
                </button>
              </div>
              <div className={styles.reservaHint}>Recibirás tu número de ticket por WhatsApp</div>
            </>
          )}
        </div>
      </div>

      {/* Mini carrito de reserva -- fijo, visible mientras se hace scroll.
          Solo franelas sueltas (extras): el kit base no se "agrega", ya está
          incluido en el wizard desde el inicio. */}
      {extras.length > 0 && (
        <div className={styles.miniCart} role="status" aria-live="polite">
          <div className={styles.miniCartHeader}>
            <span className={styles.miniCartTitle}>Tu resumen</span>
            <span className={styles.miniCartCount}>{extrasTotalQty} franela{extrasTotalQty === 1 ? '' : 's'}</span>
          </div>
          <div className={styles.miniCartList}>
            {extras.map((e, i) => (
              <div key={`${e.nombre}-${i}`} className={styles.miniCartRow}>
                <span className={styles.miniCartRowName}>
                  {e.cantidad > 1 ? `${e.cantidad} × ` : ''}{e.nombre}
                  <span className={styles.miniCartRowTalla}> · Talla {e.talla}</span>
                </span>
                <button
                  type="button"
                  className={styles.miniCartRemove}
                  aria-label={`Quitar ${e.nombre}`}
                  onClick={() => removeExtra(i)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            className={styles.miniCartCta}
            onClick={() => document.getElementById('reserva')?.scrollIntoView({ behavior: 'smooth' })}
          >
            Reservar mi kit →
          </button>
        </div>
      )}

      {patrocinio}

      {marco?.pie}
      {!marco && <CatalogFooter
        slug={slug}
        displayTitle={businessName}
        logoPath={businessLogo}
        catalogDesc={catalogDesc}
        rif={rif}
        address={address}
        location={location}
        waPhone={waPhone}
        phone={phone}
        catalogInstagram={catalogInstagram}
        catalogHours={catalogHours}
      />}
    </div>
  )
}
