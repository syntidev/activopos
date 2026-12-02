import Link from 'next/link'
import { ArrowRight, MessageCircle } from 'lucide-react'
import { BILLING_CYCLES, PLAN_DISPLAY, PLAN_FRASE, PLAN_VERB, type PlanTier } from '@/lib/plan-limits'
import { WA_BASE } from '@/lib/marketing-contact'
import { bs, usd } from '@/lib/kds-oferta' // formato sellado: $15.00 / Bs. 8,951.73
import styles from './PricingSection.module.css'

interface Props {
  /** Tasa paralela: el precio de suscripción en Bs usa la tasa paralela, nunca la BCV. 0 = se oculta el Bs. */
  bcvRate: number
  /* Reuso en la ruta vieja de /planes: sin cabecera ni enlace. Ambos default true -> portada. */
  showHeader?: boolean
  showMoreLink?: boolean
}

const TIERS: ReadonlyArray<{ tier: PlanTier; featured: boolean }> = [
  { tier: 'gratis',         featured: false },
  { tier: 'negocio_activo', featured: false },
  { tier: 'operacion',      featured: true  },
]

/**
 * Planes en la portada: 3 cards compactas (verbo, nombre, frase, precio mensual en USD y Bs, un CTA). La portada vende y lleva a /planes:
 * el selector de ciclos, el detalle y la comparativa viven solo allí. Precios de plan-limits.ts; textos de PLAN_VERB / PLAN_FRASE.
 */
export default function PricingSection({ bcvRate, showHeader = true, showMoreLink = true }: Props) {
  return (
    <section className={styles.section} id="precios" data-testid="home-planes">
      <div className={styles.container}>
        {showHeader && (
          <div className={styles.head}>
            <h2 className={styles.title}>Un plan para cada etapa de tu negocio.</h2>
            <p className={styles.subtitle}>Sin contrato anual. Cambias de plan cuando quieras.</p>
          </div>
        )}

        <div className={styles.grid}>
          {TIERS.map(({ tier, featured }) => {
            const mensual = tier === 'gratis' ? null : BILLING_CYCLES[tier].mensual.monthlyEquivalent
            return (
              <article key={tier} className={`${styles.card} ${featured ? styles.cardFeatured : ''}`} data-testid={`home-plan-${tier}`}>
                {featured && <span className={styles.badge}>Más completo</span>}
                <span className={styles.planVerb}>{PLAN_VERB[tier]}</span>
                <h3 className={styles.planName}>{PLAN_DISPLAY[tier]}</h3>
                <p className={styles.planFrase}>{PLAN_FRASE[tier]}</p>

                <div className={styles.price}>
                  {mensual === null ? (
                    <>
                      <span className={styles.priceUsd}>Gratis</span>
                      <span className={styles.priceBs}>Para siempre, sin tarjeta</span>
                    </>
                  ) : (
                    <>
                      <p className={styles.priceRow}>
                        <span className={styles.priceUsd}>{usd(mensual)}</span>
                        <span className={styles.pricePeriod}>al mes</span>
                      </p>
                      {bcvRate > 0 && <span className={styles.priceBs}>{bs(mensual, bcvRate)}</span>}
                    </>
                  )}
                </div>

                {tier === 'gratis' ? (
                  <Link href="/registro" className={styles.ctaBtn}>
                    <ArrowRight size={16} aria-hidden="true" />
                    Crear cuenta gratis
                  </Link>
                ) : (
                  <a
                    href={`${WA_BASE}?text=${encodeURIComponent(`Hola, me interesa el plan ${PLAN_DISPLAY[tier]} de ActivoPOS`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={featured ? styles.ctaBtnFeatured : styles.ctaBtn}
                  >
                    <MessageCircle size={16} aria-hidden="true" />
                    Empezar con {PLAN_DISPLAY[tier]}
                  </a>
                )}
              </article>
            )
          })}
        </div>

        {showMoreLink && (
          <div className={styles.moreWrap}>
            <Link href="/planes" className={styles.moreLink}>
              Ver todos los ciclos y detalles
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
        )}
      </div>
    </section>
  )
}
