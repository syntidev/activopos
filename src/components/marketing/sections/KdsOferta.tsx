import Image from 'next/image'
import Link from 'next/link'
import { Check, ChefHat } from 'lucide-react'
import { BILLING_CYCLES, PLAN_DISPLAY } from '@/lib/plan-limits'
import {
  KDS_ADDON_LINEAS, KDS_ADDON_MENSUAL_USD, KDS_ESTACION_LINEAS, KDS_FRASE, KDS_NOMBRE, RESTAURANTE_LINEAS, SALON_NOMBRE, bs, usd,
} from '@/lib/kds-oferta'
import styles from './KdsOferta.module.css'

interface KdsOfertaProps {
  /** Tasa paralela (precio de suscripción en Bs). 0 = se oculta el Bs. */
  bcvRate: number
  /** En la portada enlaza a /planes; en /planes no hace falta. */
  enlacePlanes?: boolean
  /** Portada: franja de una frase + los dos precios + enlace a /planes#cocina. El detalle vive solo en /planes. */
  compacta?: boolean
}

function Precio({ monto, rate, sufijo }: { monto: number; rate: number; sufijo: string }) {
  return (
    <p className={styles.precio}>
      <span className={styles.monto}>{usd(monto)}</span>
      <span className={styles.sufijo}>{sufijo}</span>
      {rate > 0 && <span className={styles.bs}>{bs(monto, rate)}</span>}
    </p>
  )
}

/** Valor agregado de Cocina en pantalla: complemento de Negocio Activo y lo que incluye Operación. Texto de kds-oferta.ts; precios de plan-limits.ts. */
export default function KdsOferta({ bcvRate, enlacePlanes = false, compacta = false }: KdsOfertaProps) {
  if (compacta) {
    const operacion = BILLING_CYCLES.operacion.mensual.totalAmount
    return (
      <section className={styles.franja} aria-labelledby="kds-franja-titulo" data-testid="kds-franja">
        <div className={styles.contenedor}>
          <div className={styles.franjaFila}>
            <span className={styles.icono} aria-hidden="true"><ChefHat size={22} /></span>
            <div className={styles.franjaTexto}>
              <h2 id="kds-franja-titulo" className={styles.franjaTitulo}>{KDS_NOMBRE}</h2>
              <p className={styles.franjaFrase}>{KDS_FRASE}</p>
              <p className={styles.franjaPrecios} data-testid="kds-franja-precios">
                Complemento <b>{usd(KDS_ADDON_MENSUAL_USD)}</b> al mes{bcvRate > 0 && ` (${bs(KDS_ADDON_MENSUAL_USD, bcvRate)})`}
                {' · '}Incluida en {PLAN_DISPLAY.operacion}, <b>{usd(operacion)}</b> al mes{bcvRate > 0 && ` (${bs(operacion, bcvRate)})`}
              </p>
            </div>
            <Link href="/planes#cocina" className={styles.franjaEnlace}>Ver {KDS_NOMBRE}</Link>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className={styles.seccion} aria-labelledby="kds-titulo" id="cocina" data-testid="kds-oferta">
      <div className={styles.contenedor}>
        <div className={styles.cabecera}>
          <span className={styles.icono} aria-hidden="true"><ChefHat size={22} /></span>
          <h2 id="kds-titulo" className={styles.titulo}>{KDS_NOMBRE}</h2>
          <p className={styles.lead}>{KDS_FRASE}</p>
        </div>

        <div className={styles.grid}>
          <article className={styles.card} data-testid="kds-addon">
            <h3 className={styles.cardTitulo}>Complemento para {PLAN_DISPLAY.negocio_activo}</h3>
            <Precio monto={KDS_ADDON_MENSUAL_USD} rate={bcvRate} sufijo="al mes" />
            <ul className={styles.lista}>
              {KDS_ADDON_LINEAS.map(l => <li key={l}><Check size={15} aria-hidden="true" /><span>{l}</span></li>)}
            </ul>
            <Image className={styles.captura} src="/marketing/kds/pedidos.png" width={1060} height={440}
              alt="Pantalla de cocina con pedidos recibidos y en preparación, cada uno con su cronómetro" />
          </article>

          <article className={`${styles.card} ${styles.cardDestacada}`} data-testid="kds-operacion">
            <h3 className={styles.cardTitulo}>Incluida en {PLAN_DISPLAY.operacion}</h3>
            <Precio monto={BILLING_CYCLES.operacion.mensual.totalAmount} rate={bcvRate} sufijo={`al mes, con ${SALON_NOMBRE}`} />
            <p className={styles.subtitulo}>Cocina por estación</p>
            <ul className={styles.lista}>
              {KDS_ESTACION_LINEAS.map(l => <li key={l}><Check size={15} aria-hidden="true" /><span>{l}</span></li>)}
            </ul>
            <p className={styles.subtitulo}>{SALON_NOMBRE}</p>
            <ul className={styles.lista}>
              {RESTAURANTE_LINEAS.map(l => <li key={l}><Check size={15} aria-hidden="true" /><span>{l}</span></li>)}
            </ul>
            <Image className={styles.captura} src="/marketing/kds/estacion.png" width={1012} height={560}
              alt="Pantalla de cocina por estación con comandas nuevas, en preparación y listas" />
          </article>
        </div>

        {enlacePlanes && (
          <p className={styles.pie}><Link href="/planes" className={styles.enlace}>Ver todos los planes y la comparativa</Link></p>
        )}
      </div>
    </section>
  )
}
