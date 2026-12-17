'use client'

import { useEffect, useRef, useState } from 'react'
import { fuentesAntesala } from './fuentes'
import styles from './AntesalaTelon.module.css'

const TOQUE_MS = 1800
const UNIDADES = [['días', 86400], ['horas', 3600], ['min', 60], ['seg', 1]] as const

interface Props {
  /** Sin enlace (telón del kit apagado) no se pinta "Reserva tu cupo": llevaría a la misma página. */
  reservaHref?: string
  /** Telón del kit visto desde la tienda: botón para volver a ella (el menú "Próximamente" trae al cliente aquí). */
  tiendaHref?: string
  /** null = el negocio no tiene un teléfono válido: no se pinta un botón que no abre ningún chat. */
  avisarUrl: string | null
  patrocinarUrl: string | null
  /** Fecha de revelación en ms, o null (sin fecha o vencida) = "Muy pronto". */
  revelacion: number | null
  /** Hora del servidor al pintar: la cuenta sale con números desde el primer byte y sin desajuste al hidratar. */
  ahora: number
}

export default function AntesalaTelon({ reservaHref, tiendaHref, avisarUrl, patrocinarUrl, revelacion, ahora: inicio }: Props) {
  const escena = useRef<HTMLElement>(null)
  const polvo = useRef<HTMLCanvasElement>(null)
  const espera = useRef<number>()
  const [ahora, setAhora] = useState(inicio)
  const [toque, setToque] = useState(false)

  useEffect(() => {
    if (!revelacion) return
    const tic = () => setAhora(Date.now())
    tic()
    const reloj = window.setInterval(tic, 1000)
    return () => window.clearInterval(reloj)
  }, [revelacion])

  // Polvo en la luz. requestAnimationFrame se detiene solo con la pestaña oculta.
  useEffect(() => {
    const lienzo = polvo.current
    const cx = lienzo?.getContext('2d')
    if (!lienzo || !cx || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const color = getComputedStyle(lienzo).color
    let motas: { x: number; y: number; r: number; v: number; a: number; f: number }[] = []
    let ancho = 0
    let alto = 0
    let dpr = 1
    let cuadroId = 0

    const medir = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      ancho = lienzo.width = lienzo.clientWidth * dpr
      alto = lienzo.height = lienzo.clientHeight * dpr
      motas = Array.from({ length: Math.min(90, Math.floor(lienzo.clientWidth / 8)) }, () => ({
        x: Math.random() * ancho, y: Math.random() * alto, r: (Math.random() * 1.6 + 0.4) * dpr,
        v: (Math.random() * 0.25 + 0.05) * dpr, a: Math.random() * 0.5 + 0.15, f: Math.random() * 6,
      }))
    }
    const cuadro = (t: number) => {
      cx.clearRect(0, 0, ancho, alto)
      cx.fillStyle = color
      for (const m of motas) {
        m.y -= m.v
        m.x += Math.sin(t / 1500 + m.f) * 0.25 * dpr
        if (m.y < -5) { m.y = alto + 5; m.x = Math.random() * ancho }
        cx.globalAlpha = m.a * (0.6 + 0.4 * Math.sin(t / 900 + m.f))
        cx.beginPath()
        cx.arc(m.x, m.y, m.r, 0, Math.PI * 2)
        cx.fill()
      }
      cuadroId = window.requestAnimationFrame(cuadro)
    }

    medir()
    window.addEventListener('resize', medir)
    cuadroId = window.requestAnimationFrame(cuadro)
    return () => {
      window.removeEventListener('resize', medir)
      window.cancelAnimationFrame(cuadroId)
    }
  }, [])

  useEffect(() => () => window.clearTimeout(espera.current), [])

  // El telón se asoma pero no abre. Quitar y volver a poner la clase reinicia la animación en cada toque.
  const asomar = () => {
    const el = escena.current
    if (!el) return
    el.classList.remove(styles.asomo)
    void el.offsetWidth
    el.classList.add(styles.asomo)
    setToque(true)
    window.clearTimeout(espera.current)
    espera.current = window.setTimeout(() => {
      el.classList.remove(styles.asomo)
      setToque(false)
    }, TOQUE_MS)
  }

  const falta = revelacion ? Math.floor((revelacion - ahora) / 1000) : 0
  let resto = falta
  const cuenta = UNIDADES.map(([nombre, segundos], i) => {
    const valor = Math.floor(resto / segundos)
    resto %= segundos
    return { nombre, texto: i === 0 ? String(valor) : String(valor).padStart(2, '0') }
  })

  return (
    <main ref={escena} className={`${styles.escena} ${fuentesAntesala}`}>
      <div className={`${styles.telon} ${styles.izq}`} data-telon onClick={asomar} />
      <div className={`${styles.telon} ${styles.der}`} data-telon onClick={asomar} />
      <div className={styles.rendija} />
      <div className={styles.bambalina} />
      <div className={styles.piso} />
      <div className={`${styles.reflector} ${styles.reflectorA}`} />
      <div className={`${styles.reflector} ${styles.reflectorB}`} />
      <div className={`${styles.foco} ${styles.focoA}`} />
      <div className={`${styles.foco} ${styles.focoB}`} />
      <canvas ref={polvo} className={styles.polvo} aria-hidden="true" />

      <section className={styles.contenido}>
        <p className={styles.presenta}>OnBike Margarita presenta</p>
        <h1 className={styles.cifra}>200K</h1>
        <p className={styles.evento}>Gran Fondo Virgen del Valle 2027</p>
        <p className={styles.frase}>Detrás de este telón se está cosiendo algo grande. Muy pronto se levanta.</p>
        {falta > 0 ? (
          <div className={styles.cuenta} role="timer" aria-label="Tiempo para la revelación">
            {cuenta.map(c => (
              <div key={c.nombre}><b>{c.texto}</b><span>{c.nombre}</span></div>
            ))}
          </div>
        ) : (
          <p className={styles.pronto}>Muy pronto</p>
        )}
        <div className={styles.acciones}>
          {avisarUrl && (
            <a className={`${styles.btn} ${styles.principal}`} href={avisarUrl} target="_blank" rel="noopener noreferrer">
              Avísame cuando se revele
            </a>
          )}
          {/* <a> y no <Link>: así no se precarga nada de la reserva desde la antesala. */}
          {reservaHref && <a className={`${styles.btn} ${styles.secundario}`} href={reservaHref}>Reserva tu cupo</a>}
          {tiendaHref && <a className={`${styles.btn} ${styles.secundario}`} href={tiendaHref} data-testid="telon-volver-tienda">Volver a la tienda</a>}
        </div>
      </section>

      <p className={`${styles.toque} ${toque ? styles.ver : ''}`} role="status">{toque ? 'Todavía no… paciencia' : ''}</p>
      {patrocinarUrl && (
        <p className={styles.patro}>
          ¿Tu marca en este escenario el día de la revelación?{' '}
          <a href={patrocinarUrl} target="_blank" rel="noopener noreferrer">Sé patrocinante fundador</a>
        </p>
      )}
    </main>
  )
}
