export const dynamic = 'force-dynamic'
import type { Metadata } from 'next'
import { getBcvRate, getParallelRate } from '@/lib/bcv'
import { BILLING_CYCLES, PLAN_DISPLAY, PLAN_LIMITS, WORKING_ADDON_CYCLES } from '@/lib/plan-limits'
import { KDS_FAQ_PREGUNTA, KDS_NOMBRE, SALON_NOMBRE, kdsFaqRespuesta } from '@/lib/kds-oferta'
import KdsOferta from '@/components/marketing/sections/KdsOferta'
import HeroSection from '@/components/marketing/sections/HeroSection'
import PainSection from '@/components/marketing/sections/PainSection'
import LivePulseSection from '@/components/marketing/sections/LivePulseSection'
import TickerSection from '@/components/marketing/sections/TickerSection'
import FeatureListBentoSection from '@/components/marketing/sections/FeatureListBentoSection'
import SegmentsSection from '@/components/marketing/sections/SegmentsSection'
import PricingSection from '@/components/marketing/sections/PricingSection'
import TestimonialsSection from '@/components/marketing/sections/TestimonialsSection'
import FinalCTASection from '@/components/marketing/sections/FinalCTASection'
import CobroVenezuelaSection from '@/components/marketing/sections/CobroVenezuelaSection'
import RestaurantesSection from '@/components/marketing/sections/RestaurantesSection'
import CatalogoPlantillasSection from '@/components/marketing/sections/CatalogoPlantillasSection'
import { COBRO_PUNTOS, PLANTILLAS, RESTAURANTE_NOTA_PLAN, RESTAURANTE_PUNTOS } from '@/lib/landing-novedades'
import LandingAnimations from '@/components/marketing/LandingAnimations'
import styles from './page.module.css'

// SEO: título y descripción con lo que hoy hace el sistema (tiendas, restaurantes y cafés; cobro en $ y Bs; catálogo).
const META_DESCRIPCION =
  'Cobra en dólares y bolívares con la tasa BCV, toma pedidos en tableta, manda a cocina y vende por WhatsApp con tu catálogo. El POS hecho para Venezuela.'

export const metadata: Metadata = {
  title: 'POS para tiendas, restaurantes y cafés en Venezuela',
  description: META_DESCRIPCION,
  alternates: {
    canonical: 'https://activopos.com',
  },
  openGraph: {
    title: 'ActivoPOS — POS para tiendas, restaurantes y cafés en Venezuela',
    description: META_DESCRIPCION,
    url: 'https://activopos.com/',
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'ActivoPOS — El POS para negocios que andan activos' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ActivoPOS — POS para tiendas, restaurantes y cafés en Venezuela',
    description: META_DESCRIPCION,
    images: ['/og-image.png'],
  },
}

export const revalidate = 300

// Escapa `<` para que el JSON no pueda cerrar el <script> contenedor
const ld = (obj: unknown): string => JSON.stringify(obj).replace(/</g, '\\u003c')

const ORGANIZATION_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'ActivoPOS',
  url: 'https://activopos.com',
  logo: 'https://activopos.com/activopos-logo-flat-positive.png',
  description: 'Sistema de punto de venta e inventario diseñado nativamente para pequeñas y medianas empresas venezolanas.',
  foundingDate: '2025',
  areaServed: 'VE',
  knowsLanguage: 'es-VE',
  contactPoint: {
    '@type': 'ContactPoint',
    contactType: 'customer support',
    availableLanguage: 'Spanish',
    url: 'https://wa.me/584243244788',
  },
  parentOrganization: {
    '@type': 'Organization',
    name: 'SYNTIdev',
    url: 'https://synti.dev',
  },
  sameAs: [
    'https://synti.dev',
    'https://syntiweb.com',
    'https://lleva.app',
    'https://ordena.menu',
    'https://instagram.com/activopos',
    'https://facebook.com/activopos',
  ],
}

// Precios y límites salen de plan-limits.ts: al activar PRICES_PUBLISHED este JSON-LD cambia solo.
const NA = BILLING_CYCLES.negocio_activo

const SOFTWARE_APPLICATION_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'ActivoPOS',
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Web',
  description: 'POS SaaS multimoneda para negocios venezolanos. Ventas, inventario, catálogo digital con checkout por WhatsApp, finanzas y reportes. Funciona desde el celular sin hardware adicional.',
  url: 'https://activopos.com',
  inLanguage: 'es-VE',
  // Mismas funciones que muestran las secciones de la portada (src/lib/landing-novedades.ts), cada una respaldada por el código.
  featureList: [
    ...COBRO_PUNTOS, ...RESTAURANTE_PUNTOS,
    ...PLANTILLAS.map(p => ({ titulo: `Catálogo con plantilla ${p.nombre}` })),
  ].map(p => p.titulo),
  offers: [
    {
      '@type': 'Offer',
      name: 'Gratis',
      price: '0.00',
      priceCurrency: 'USD',
      priceValidUntil: '2027-12-31',
      description: `Hasta ${PLAN_LIMITS.gratis.products} productos, ${PLAN_LIMITS.gratis.users} usuario, caja táctil y dólar BCV al día. Gratis para siempre.`,
    },
    {
      '@type': 'Offer',
      name: 'Negocio Activo — Mensual',
      price: NA.mensual.totalAmount.toFixed(2),
      priceCurrency: 'USD',
      priceValidUntil: '2027-12-31',
      description: `Productos ilimitados, hasta ${PLAN_LIMITS.negocio_activo.users} usuarios, catálogo digital, finanzas completas.`,
    },
    {
      '@type': 'Offer',
      name: 'Negocio Activo — Anual',
      price: NA.anual.totalAmount.toFixed(2),
      priceCurrency: 'USD',
      priceValidUntil: '2027-12-31',
      // El ahorro sale de plan-limits (30% sellado de marketing); antes decía 32% a mano y contradecía la fuente única.
      description: `Equivale a $${BILLING_CYCLES.negocio_activo.anual.monthlyEquivalent.toFixed(2)} por mes. ${BILLING_CYCLES.negocio_activo.anual.savingsPct}% de ahorro vs mensual.`,
    },
    ...(['mensual', 'anual'] as const).map(c => ({
      '@type': 'Offer',
      name: `${PLAN_DISPLAY.operacion} — ${c === 'mensual' ? 'Mensual' : 'Anual'}`,
      price: BILLING_CYCLES.operacion[c].totalAmount.toFixed(2),
      priceCurrency: 'USD',
      priceValidUntil: '2027-12-31',
      description: `Incluye ${KDS_NOMBRE} y ${SALON_NOMBRE}: plano de tu local, una cuenta por mesa, dividir la cuenta y propinas.`,
    })),
    ...(['mensual', 'anual'] as const).map(c => ({
      '@type': 'Offer',
      name: `${KDS_NOMBRE} (complemento) — ${c === 'mensual' ? 'Mensual' : 'Anual'}`,
      price: WORKING_ADDON_CYCLES.kds[c].totalAmount.toFixed(2),
      priceCurrency: 'USD',
      priceValidUntil: '2027-12-31',
      description: `Complemento para un plan de pago: ${KDS_NOMBRE.toLowerCase()} para los pedidos que mandas a cocina.`,
    })),
  ],
  provider: {
    '@type': 'Organization',
    name: 'SYNTIdev',
    url: 'https://synti.dev',
  },
  author: {
    '@type': 'Organization',
    name: 'SYNTIdev',
    url: 'https://synti.dev',
  },
}

// FAQPage de homepage — distinto del de /faq (otra URL, sin colisión)
const FAQ_PAGE_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: [
    {
      '@type': 'Question',
      name: '¿ActivoPOS hace facturación SENIAT?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'No. ActivoPOS complementa la facturación SENIAT, no la reemplaza. Es un sistema de control de ventas e inventario.',
      },
    },
    {
      '@type': 'Question',
      name: '¿Cuánto cuesta ActivoPOS?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: `El plan Gratis es $0 para siempre. El plan Negocio Activo cuesta $${NA.mensual.monthlyEquivalent} al mes, o $${NA.anual.monthlyEquivalent} al mes si pagas anual ($${NA.anual.totalAmount} al año). El plan ${PLAN_DISPLAY.operacion} cuesta $${BILLING_CYCLES.operacion.mensual.monthlyEquivalent} al mes e incluye ${KDS_NOMBRE} y ${SALON_NOMBRE}.`,
      },
    },
    {
      '@type': 'Question',
      name: KDS_FAQ_PREGUNTA,
      acceptedAnswer: { '@type': 'Answer', text: kdsFaqRespuesta() },
    },
    {
      '@type': 'Question',
      name: '¿ActivoPOS sirve para restaurantes y cafés?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: `Sí. El Modo Caja lleva una cuenta por mesa o por nombre, marcha a cocina con comanda y separa la cuenta. El Modo mesero en tableta toma pedidos con PIN y no cobra. ${RESTAURANTE_NOTA_PLAN} Además: Antonio recuerda los rituales de servicio, el cliente deja su opinión con el QR del ticket y puedes mandar el comprobante por WhatsApp.`,
      },
    },
    {
      '@type': 'Question',
      name: '¿ActivoPOS funciona en Venezuela con Pago Móvil?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Sí. Acepta Pago Móvil, Zelle, Binance, USDT, Zinli y efectivo. La tasa BCV se actualiza automáticamente en cada venta.',
      },
    },
    {
      '@type': 'Question',
      name: '¿Necesito instalar algo para usar ActivoPOS?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'No. Es una aplicación web que funciona desde el celular, tablet o computadora, sin instalación. No requiere hardware adicional.',
      },
    },
    {
      '@type': 'Question',
      name: '¿ActivoPOS tiene catálogo digital?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Sí. Incluye catálogo digital público con URL propia, código QR descargable y pedidos por WhatsApp automáticos.',
      },
    },
  ],
}

export default async function LandingPage() {
  const bcvRate = await getBcvRate()
  // Precio de suscripción en Bs = tasa paralela, nunca BCV. 0 => la card oculta el Bs.
  const subscriptionRate = (await getParallelRate()) ?? 0

  return (
    <div className={styles.page}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: ld(ORGANIZATION_JSON_LD) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: ld(SOFTWARE_APPLICATION_JSON_LD) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: ld(FAQ_PAGE_JSON_LD) }}
      />
      <LandingAnimations />
      <HeroSection bcvRate={bcvRate} />
      <PainSection />
      <LivePulseSection />
      <TickerSection />
      <FeatureListBentoSection />
      <CobroVenezuelaSection />
      <RestaurantesSection />
      <CatalogoPlantillasSection />
      <SegmentsSection />
      <PricingSection bcvRate={subscriptionRate} />
      <KdsOferta bcvRate={subscriptionRate} compacta />
      <TestimonialsSection />
      <FinalCTASection />
    </div>
  )
}
