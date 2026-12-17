import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth'
import { OpinionesPanel } from './OpinionesPanel'

export const metadata = { title: 'Opiniones — ActivoPOS' }

/** Reportes › Opiniones: la opinión privada de los clientes. Solo admin (la API responde 403 a cajero y mesero). */
export default async function Page() {
  const session = await getSession()
  if (!session) redirect('/login')
  if (session.role !== 'admin' && session.role !== 'super_admin') redirect('/pos')
  return <OpinionesPanel />
}
