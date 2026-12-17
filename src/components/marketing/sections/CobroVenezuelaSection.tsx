import CapturaApp from '@/components/marketing/shared/CapturaApp'
import { ICONO_NOVEDAD } from '@/components/marketing/shared/iconoNovedad'
import { COBRO_CAPTURA, COBRO_PUNTOS } from '@/lib/landing-novedades'
import styles from './CobroVenezuelaSection.module.css'

/** "Cobra como cobra Venezuela": divisa y Bs con tasa BCV, pago mixto con vuelto, descuento por divisa y crédito. Captura real del cobro. */
export default function CobroVenezuelaSection() {
  return (
    <section className={styles.section} aria-labelledby="cobro-titulo" data-testid="landing-cobro">
      <div className={styles.container}>
        <div className={styles.media} data-reveal>
          <CapturaApp
            captura={COBRO_CAPTURA}
            className={styles.captura}
            sizes="(min-width: 1024px) 600px, (min-width: 640px) 90vw, 330px"
          />
        </div>
        <div className={styles.copy}>
          <h2 id="cobro-titulo" className={styles.title}>Cobra como cobra Venezuela.</h2>
          <p className={styles.subtitle}>Dólares, bolívares, Pago Móvil y Zelle en el mismo ticket. Sin calculadora al lado.</p>
          <ul className={styles.lista}>
            {COBRO_PUNTOS.map(p => {
              const Icono = ICONO_NOVEDAD[p.icono]
              return (
                <li key={p.titulo} className={styles.punto}>
                  <span className={styles.icono} aria-hidden="true"><Icono size={18} strokeWidth={2} /></span>
                  <div>
                    <h3 className={styles.puntoTitulo}>{p.titulo}</h3>
                    <p className={styles.puntoTexto}>{p.texto}</p>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </section>
  )
}
