import type { Metadata } from 'next'
import { estadoOpinion } from '@/lib/opinion-server'
import type { EstadoOpinion } from '@/lib/opinion-server'
import { OpinionForm } from '@/components/opinion/OpinionForm'
import { TEXTO_GOOGLE } from '@/types/opinion'
import s from './opina.module.css'

/**
 * /opina/<token> — opinión privada del cliente (QR del ticket o del comprobante). Pública, sin login, siempre clara.
 * Si el enlace no sirve (inválido, vencido, ya usado, negocio sin opiniones) lo dice con claridad; Google se ofrece igual
 * cuando el negocio lo configuró (regla legal: a todos, sin filtro).
 */
export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: '¿Cómo te atendimos?', robots: { index: false, follow: false } }

const AVISO = {
  invalido: { titulo: 'Este enlace no es válido', texto: 'Revisa que hayas escaneado el código completo del ticket.' },
  caducado: { titulo: 'Este enlace ya venció', texto: 'Las opiniones se reciben hasta 7 días después de la compra.' },
  usado:    { titulo: 'Ya recibimos tu opinión', texto: '¡Gracias! Cada compra se puede opinar una sola vez.' },
  apagado:  { titulo: 'Opiniones en pausa', texto: 'Este negocio no está recibiendo opiniones ahora.' },
} as const

/** Un enlace con %-escapes rotos (p. ej. /opina/%E0%A4%A) es un enlace inválido, no un error 500. */
function decodificar(token: string): string | null {
  try {
    return decodeURIComponent(token)
  } catch {
    return null
  }
}

export default async function OpinaPage({ params }: { params: { token: string } }) {
  const token = decodificar(params.token)
  const est: EstadoOpinion = token === null ? { estado: 'invalido', publica: null } : await estadoOpinion(token)

  return (
    <main className={s.pagina} data-theme="light">
      {est.estado === 'lista' ? (
        <OpinionForm token={token ?? ''} publica={est.publica} modo="qr" />
      ) : (
        <section className={s.aviso} data-testid="opinion-aviso" data-estado={est.estado}>
          {est.publica && <p className={s.negocio}>{est.publica.negocio}</p>}
          <h1 className={s.titulo}>{AVISO[est.estado].titulo}</h1>
          <p className={s.texto}>{AVISO[est.estado].texto}</p>
          {est.publica?.google_url && (
            <aside className={s.google} data-testid="opinion-google">
              <p className={s.texto}>{TEXTO_GOOGLE}</p>
              <a className={s.googleBoton} href={est.publica.google_url} target="_blank" rel="noopener noreferrer">Contarlo en Google</a>
            </aside>
          )}
        </section>
      )}
      <footer className={s.pie}>Opinión privada · ActivoPOS</footer>
    </main>
  )
}
