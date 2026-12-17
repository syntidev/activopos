import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth'
import { puedeUsarServicio } from '@/lib/servicio/server'
import { MiTurno } from './MiTurno'

export const metadata: Metadata = { title: 'Mi turno' }

/**
 * "Mi turno" (servicio F4): cómo va el servicio de quien está en sesión (mesero, cajero o el dueño). Se entra desde la barra
 * de /mesero y del Modo Caja. Solo sus propios números (la API no acepta pedir a otra persona).
 */
export default async function MiTurnoPage({ searchParams }: { searchParams: { desde?: string } }) {
  const session = await getSession()
  if (!session) redirect('/login')
  if (!puedeUsarServicio(session.role)) redirect('/')
  const volver = session.role === 'mesero' || searchParams.desde === 'mesero' ? '/mesero' : '/pos'
  return <MiTurno nombre={session.name} volver={volver} />
}
