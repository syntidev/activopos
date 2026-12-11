import type { Metadata, Viewport } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { FranjaPatrocinantes, cargarPatrocinantes } from '@/components/evento/Patrocinantes'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { antesala, eventoMetadata, loadEvento } from '@/lib/evento'
import { whatsappUrl } from '@/lib/whatsapp-message'
import AntesalaTelon from './AntesalaTelon'
// Import estático: sale por /_next/static, que el subdominio del evento sí deja pasar (public/ da 404 allí).
import ogAntesala from './og-antesala.jpg'
import styles from './evento.module.css'

// Portada PROVISIONAL (L0). El diseño llega en L1. Con EVENTO_200K_ANTESALA=1 la tapa la antesala (L0b).
export const dynamic = 'force-dynamic'

interface Props { params: { slug: string } }

// ponytail: textos fijos de ESTA edición; la antesala se borra al revelar.
const ANTESALA_TITULO = '200K · Gran Fondo Virgen del Valle 2027 · Muy pronto'
const ANTESALA_DESCRIPCION = 'Detrás de este telón se está cosiendo algo grande. Muy pronto se levanta.'

export function generateViewport(): Viewport {
  return antesala(Date.now())
    ? { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#05070D' }
    : { width: 'device-width', initialScale: 1, themeColor: '#EF8E01' }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const evento = await loadEvento(params.slug)
  if (!evento) return {}
  const { nombre, config } = evento
  if (!antesala(Date.now())) {
    return eventoMetadata(params.slug, '/', nombre, [nombre, config.fecha_texto, 'Reserva tu kit oficial.'].filter(Boolean).join(' · '))
  }
  const base = eventoMetadata(params.slug, '/', ANTESALA_TITULO, ANTESALA_DESCRIPCION)
  const imagen = {
    url:    new URL(ogAntesala.src, String(base.alternates?.canonical)).href,
    width:  ogAntesala.width,
    height: ogAntesala.height,
    alt:    'Telón rojo cerrado con reflectores: 200K Gran Fondo Virgen del Valle 2027',
  }
  return {
    ...base,
    robots:    { index: false, follow: false },
    openGraph: { ...base.openGraph, images: [imagen] },
    twitter:   { card: 'summary_large_image', title: ANTESALA_TITULO, description: ANTESALA_DESCRIPCION, images: [imagen.url] },
  }
}

export default async function EventoPage({ params }: Props) {
  const evento = await loadEvento(params.slug)
  if (!evento) notFound()
  const enSubdominio = currentCustomDomain()?.kind === 'evento'
  const kitHref = enSubdominio ? '/kit' : `/evento/${params.slug}/kit`

  const ahora = Date.now()
  const modo = antesala(ahora)
  if (modo) {
    return (
      <AntesalaTelon
        reservaHref={kitHref}
        avisarUrl={whatsappUrl(evento.telefono, 'Hola, avísenme cuando revelen el maillot del 200K VDV 2027')}
        patrocinarUrl={whatsappUrl(evento.telefono, 'Quiero ser patrocinante fundador del 200K VDV 2027')}
        revelacion={modo.revelacion}
        ahora={ahora}
      />
    )
  }

  // La antesala ya salió arriba: las franjas solo existen con la portada destapada.
  const [oficial, franja, pie] = await Promise.all([
    cargarPatrocinantes(evento.eventoId, params.slug, 'portada_oficial'),
    cargarPatrocinantes(evento.eventoId, params.slug, 'portada_franja'),
    cargarPatrocinantes(evento.eventoId, params.slug, 'pie'),
  ])
  const muroHref = enSubdominio ? '/patrocinantes' : `/evento/${params.slug}/patrocinantes`

  return (
    <main className={styles.sitio}>
      <div className={styles.portada}>
        <h1 className={styles.nombre}>{evento.nombre}</h1>
        {evento.config.fecha_texto && <p className={styles.fecha}>{evento.config.fecha_texto}</p>}
        <Link href={kitHref} className={styles.reservar}>
          Reserva tu kit
        </Link>
      </div>
      <FranjaPatrocinantes titulo="Patrocinador oficial" lista={oficial} testid="franja-oficial" />
      <FranjaPatrocinantes titulo="Con el apoyo de" lista={franja} testid="franja-aliados" />
      <FranjaPatrocinantes titulo="Aliados del 200K" lista={pie} testid="franja-pie" />
      {evento.eventoId !== null && <Link href={muroHref} className={styles.enlace}>Patrocinantes del 200K</Link>}
    </main>
  )
}
