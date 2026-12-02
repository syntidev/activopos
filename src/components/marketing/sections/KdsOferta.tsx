import Image from 'next/image'
import Link from 'next/link'
import { Check, ChefHat } from 'lucide-react'
import { BILLING_CYCLES, LADDER_NAME } from '@/lib/plan-limits'
import {
  KDS_ADDON_LINEAS, KDS_ADDON_MENSUAL_USD, KDS_ESTACION_LINEAS, KDS_NOMBRE, RESTAURANTE_LINEAS, bs, usd,
} from '@/lib/kds-oferta'
import styles from './KdsOferta.module.css'

interface KdsOfertaProps {
  /** Tasa paralela (precio de suscripción en Bs). 0 = se oculta el Bs. */
  bcvRate: number
  /** En la portada enlaza a /planes; en /planes no hace falta. */
  enlacePlanes?: boolean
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

/** Valor agregado del KDS: add-on sobre Entrada y lo que incluye Operación. Texto de kds-oferta.ts; precios de plan-limits.ts. */
export default function KdsOferta({ bcvRate, enlacePlanes = false }: KdsOfertaProps) {
  return (
    <section className={styles.seccion} aria-labelledby="kds-titulo" id="cocina" data-testid="kds-oferta">
      <div className={styles.contenedor}>
        <div className={styles.cabecera}>
          <span className={styles.icono} aria-hidden="true"><ChefHat size={22} /></span>
          <h2 id="kds-titulo" className={styles.titulo}>{KDS_NOMBRE}</h2>
          <p className={styles.lead}>Una pantalla para la cocina: los pedidos llegan, se preparan y se marcan listos.</p>
        </div>

        <div className={styles.grid}>
          <article className={styles.card} data-testid="kds-addon">
            <h3 className={styles.cardTitulo}>Add-on sobre {LADDER_NAME.negocio_activo}</h3>
            <Precio monto={KDS_ADDON_MENSUAL_USD} rate={bcvRate} sufijo="al mes" />
            <ul className={styles.lista}>
              {KDS_ADDON_LINEAS.map(l => <li key={l}><Check size={15} aria-hidden="true" /><span>{l}</span></li>)}
            </ul>
            <Image className={styles.captura} src="/marketing/kds/pedidos.png" width={1060} height={440}
              alt="Pantalla de cocina con pedidos recibidos y en preparación, cada uno con su cronómetro" />
          </article>

          <article className={`${styles.card} ${styles.cardDestacada}`} data-testid="kds-operacion">
            <h3 className={styles.cardTitulo}>Incluido en {LADDER_NAME.operacion}</h3>
            <Precio monto={BILLING_CYCLES.operacion.mensual.totalAmount} rate={bcvRate} sufijo="al mes, con Restaurante" />
            <p className={styles.subtitulo}>KDS por estación</p>
            <ul className={styles.lista}>
              {KDS_ESTACION_LINEAS.map(l => <li key={l}><Check size={15} aria-hidden="true" /><span>{l}</span></li>)}
            </ul>
            <p className={styles.subtitulo}>Restaurante</p>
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
