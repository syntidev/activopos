import Link from 'next/link'
import type { EventoPublico } from '@/lib/evento'
import type { NivelInformativo } from '@/lib/evento-landing'
import type { PatrocinadorPublico } from '@/types/patrocinios'
import type { PuntoPublico } from '@/types/evento-puntos'
import GrillaLogos from '@/components/evento/GrillaLogos'
import LogoMarca from '@/components/evento/LogoMarca'
import MarcaAgua from '@/components/evento/MarcaAgua'
import { whatsappUrl } from '@/lib/whatsapp-message'
import { fuentesV200 } from '../fuentes'
import BarraReservar from './BarraReservar'
import Cuenta from './Cuenta'
import ImagenSitio from './ImagenSitio'
import { Escena } from './Escena'
import { Hidratacion } from './Hidratacion'
import Revelacion from './Revelacion'
import styles from './landing.module.css'

/** Hora de Venezuela (UTC-4, sin horario de verano): la cuenta llega a cero a las 00:00 del día del evento. */
const ZONA_EVENTO = '-04:00'

interface Props {
  evento: EventoPublico
  kitHref: string
  muroHref: string
  /** "La Ruta": con vista previa lleva el token para que la antesala no la tape. */
  rutaHref: string
  puntos: PuntoPublico[]
  oficial: PatrocinadorPublico[]
  aliados: PatrocinadorPublico[]
  pie: PatrocinadorPublico[]
  kitIncluye: string[]
  niveles: NivelInformativo[]
  /** Hora del servidor al pintar (la cuenta sale igual en servidor y cliente). */
  ahora: number
  /** Enlace de vista previa del dueño: franja fija y sin revelación. */
  vistaPrevia: boolean
  /** La revelación (telón que se abre) solo la ve el público, una vez, cuando ya no hay antesala. */
  conRevelacion: boolean
  creditoSlug: string
}

/** Espacio de imagen que el organizador aún no subió (el maillot no se publica hasta la revelación). */
function MuyPronto({ clase }: { clase: string }) {
  return <div className={`${styles.muyPronto} ${clase}`} data-testid="muy-pronto"><span>Muy pronto</span></div>
}

/** Un patrocinante: siempre por LogoMarca (contain, fondo según el logo, enlace con conteo de clics). */
function Logo({ p, tamano }: { p: PatrocinadorPublico; tamano: 'mediano' | 'pequeno' }) {
  return <LogoMarca src={p.logo} nombre={p.empresa} href={p.url} tamano={tamano} testid="logo-patrocinante" />
}

export default function LandingVdv({ evento, kitHref, muroHref, rutaHref, puntos, oficial, aliados, pie, kitIncluye, niveles, ahora, vistaPrevia, conRevelacion, creditoSlug }: Props) {
  const { nombre, organizador, direccion, imagenes, cifras, fecha, config } = evento
  const anio = fecha.slice(0, 4)
  const objetivo = Date.parse(`${fecha}T00:00:00${ZONA_EVENTO}`)
  const marcaUrl = whatsappUrl(evento.telefono, `Hola, quiero información para ser patrocinante del ${nombre}`)
  const cifrasVisibles: { valor: string; etiqueta: string }[] = [
    { valor: String(cifras.kilometros), etiqueta: 'kilómetros' },
    ...(cifras.ciclistas ? [{ valor: cifras.ciclistas, etiqueta: 'ciclistas' }] : []),
    ...(cifras.ediciones ? [{ valor: cifras.ediciones, etiqueta: cifras.ediciones === '1' ? 'edición' : 'ediciones' }] : []),
    ...(puntos.length > 0 ? [{ valor: String(puntos.length), etiqueta: puntos.length === 1 ? 'hidratación' : 'hidrataciones' }] : []),
    { valor: '1', etiqueta: 'isla' },
  ]

  return (
    <div className={`${styles.sitio} ${fuentesV200}`} data-testid="landing-vdv">
      <MarcaAgua />
      {conRevelacion && <Revelacion />}
      {vistaPrevia && (
        <div className={styles.vistaPrevia} role="status" data-testid="franja-vista-previa">
          VISTA PREVIA · el público ve el telón
        </div>
      )}
      <header className={`${styles.encabezado} ${vistaPrevia ? styles.conFranja : ''}`}>
        <a className={styles.marcaLogotipo} href="#inicio" aria-label="200K, inicio">200K</a>
        <nav className={styles.nav} aria-label="Secciones">
          <a href="#kit">Kit</a>
          {puntos.length > 0 && <a href="#hidratacion">Hidratación</a>}
          {aliados.length > 0 && <a href="#aliados">Aliados</a>}
          <a href="#patro">Tu marca</a>
        </nav>
        <Link href={kitHref} className={styles.btn} data-testid="cta-encabezado">Reserva tu kit</Link>
      </header>

      <main id="inicio">
        <section className={styles.hero} data-testid="seccion-portada">
          {imagenes.portada
            ? <ImagenSitio ruta={imagenes.portada} alt="" sizes="100vw" prioridad className={styles.heroImagen} />
            : <MuyPronto clase={styles.heroPronto} />}
          <div className={styles.heroVelo} />
          <div className={styles.heroTexto}>
            <p className={styles.kicker}>{organizador} presenta</p>
            <h1 className={styles.h1}>{nombre}</h1>
            <p className={styles.heroLinea}>{cifras.kilometros} km por la Isla de Margarita{config.fecha_texto ? ` · ${config.fecha_texto}` : ''}</p>
            <Cuenta objetivo={objetivo} ahora={ahora} />
            <Link href={kitHref} className={styles.btn} data-testid="cta-portada">Reserva tu kit oficial →</Link>
          </div>
        </section>

        {oficial.length > 0 && (
          <div className={styles.oficial} data-testid="franja-oficial">
            <small>Presentado por</small>
            <div className={styles.oficialLogos}>{oficial.map(p => <Logo key={p.id} p={p} tamano="mediano" />)}</div>
          </div>
        )}

        <section id="kit" className={styles.seccion} data-testid="seccion-kit">
          <div className={styles.kit}>
            {imagenes.kit
              ? <div className={styles.kitFoto}><ImagenSitio ruta={imagenes.kit} alt={`Kit oficial ${anio}`} sizes="(min-width: 760px) 50vw, 100vw" /></div>
              : <MuyPronto clase={styles.kitPronto} />}
            <div>
              <h2 className={styles.h2}>Kit oficial {anio}</h2>
              <p className={styles.sub}>Edición limitada: reserva tu talla.</p>
              {kitIncluye.length > 0 && (
                <ul className={styles.items} aria-label="Qué incluye el kit">
                  {kitIncluye.map(n => <li key={n}>{n}<span>Incluido</span></li>)}
                </ul>
              )}
              <Link href={kitHref} className={styles.btn} data-testid="cta-kit">Reservar mi kit</Link>
            </div>
          </div>
          {imagenes.kit_detalle && (
            <div className={styles.kitDetalle}><ImagenSitio ruta={imagenes.kit_detalle} alt="Kit oficial: detalle" sizes="(min-width: 1100px) 1100px, 100vw" /></div>
          )}
        </section>

        <Escena />
        <div className={styles.duna} aria-hidden="true" />
        <div className={styles.cifras} data-n={cifrasVisibles.length} data-testid="cifras">
          {cifrasVisibles.map(c => <div key={c.etiqueta}><b>{c.valor}</b><span>{c.etiqueta}</span></div>)}
        </div>
        <div className={`${styles.duna} ${styles.dunaInv}`} aria-hidden="true" />

        {aliados.length > 0 && (
          <section id="aliados" className={styles.seccion} data-testid="seccion-aliados">
            <h2 className={styles.h2}>Aliados del 200K</h2>
            <p className={styles.sub}>Las marcas que ruedan con nosotros</p>
            <GrillaLogos maxEscritorio={5}>{aliados.map(p => <Logo key={p.id} p={p} tamano="mediano" />)}</GrillaLogos>
          </section>
        )}

        <Hidratacion puntos={puntos} kilometros={cifras.kilometros} rutaHref={rutaHref} salida={evento.salidaNombre} meta={evento.metaNombre} />

        <section id="patro" className={styles.seccion} data-testid="seccion-marca">
          <div className={styles.vitrina}>
            <h2 className={styles.h2}>Tu marca en el 200K</h2>
            <p>Cada ciclista que reserva su kit y recorre este sitio ve tu marca. Elige el paquete que va contigo; el organizador te cuenta cómo se ve y cómo se paga.</p>
            {niveles.length > 0 && (
              <ul className={styles.niveles}>
                {niveles.map((n, i) => (
                  <li key={n.id} className={`${styles.nivel} ${i === 0 ? styles.nivelTop : ''}`}>
                    <h3>{n.nombre}</h3>
                    {n.incluye.length > 0 && <ul>{n.incluye.map(x => <li key={x}>{x}</li>)}</ul>}
                  </li>
                ))}
              </ul>
            )}
            {marcaUrl && <a href={marcaUrl} target="_blank" rel="noopener noreferrer" className={styles.btn} data-testid="cta-organizador">Contactar al organizador</a>}
          </div>
        </section>

        {pie.length > 0 && (
          <div className={styles.pie} data-testid="franja-pie"><GrillaLogos maxMovil={3} maxEscritorio={6}>{pie.map(p => <Logo key={p.id} p={p} tamano="pequeno" />)}</GrillaLogos></div>
        )}
      </main>

      <footer className={styles.pieSitio}>
        <p><b>{organizador}</b>{direccion ? ` · ${direccion}` : ''}</p>
        <p><Link href={muroHref}>Patrocinantes del 200K</Link></p>
        <p className={styles.credito} data-testid="platform-credit">
          <a href={`https://activopos.com/?utm_source=${encodeURIComponent(creditoSlug)}&utm_medium=evento`} target="_blank" rel="noopener">
            Desarrollado por <b>ActivoPOS.com</b>
          </a>
        </p>
      </footer>

      <BarraReservar href={kitHref} anio={anio} />
    </div>
  )
}
