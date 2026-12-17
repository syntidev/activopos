import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth'
import { VentaSugeridaPanel } from './VentaSugeridaPanel'

export const metadata = { title: 'Venta sugerida — ActivoPOS' }

/** Reportes › Venta sugerida: qué sugiere el asistente y cuánto vende. Solo admin (la API responde 403 al mesero). */
export default async function Page() {
  const session = await getSession()
  if (!session) redirect('/login')
  if (session.role !== 'admin' && session.role !== 'super_admin') redirect('/pos')
  return <VentaSugeridaPanel />
}
