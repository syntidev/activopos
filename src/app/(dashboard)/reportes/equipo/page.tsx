import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth'
import { DesempenoPanel } from './DesempenoPanel'

export const metadata = { title: 'Desempeño del servicio — ActivoPOS' }

/** Equipo › Desempeño del servicio (servicio F4): por persona y semana, exportable. Solo admin (la API responde 403 al resto). */
export default async function Page({ searchParams }: { searchParams: { semana?: string } }) {
  const session = await getSession()
  if (!session) redirect('/login')
  if (session.role !== 'admin' && session.role !== 'super_admin') redirect('/pos')
  return <DesempenoPanel semanaInicial={searchParams.semana ?? null} />
}
