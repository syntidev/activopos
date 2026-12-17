'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Info, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { avisoModos } from '@/lib/roles-info'
import styles from './AvisoModos.module.css'

interface AvisoModosProps {
  /** Solo se monta para admin / super_admin: el cajero y el mesero nunca lo ven. */
  userId:     number
  modoCaja:   boolean
  modoMesero: boolean
}

const clave = (userId: number): string => `activopos:aviso-modos:${userId}`

function leerDescartado(userId: number): boolean {
  try { return window.localStorage.getItem(clave(userId)) === '1' } catch { return false }
}

/**
 * Recordatorio discreto en el POS: el negocio puede trabajar por cuentas (Modo Caja) y tomar pedidos en tableta (Modo mesero).
 * Se descarta con la X y no vuelve para ese usuario (localStorage; si el navegador lo bloquea, solo dura la sesión de la página).
 */
export function AvisoModos({ userId, modoCaja, modoMesero }: AvisoModosProps) {
  const [visible, setVisible] = useState(false)
  const texto = avisoModos(modoCaja, modoMesero)

  useEffect(() => { setVisible(!leerDescartado(userId)) }, [userId])

  if (!texto || !visible) return null

  const descartar = (): void => {
    setVisible(false)
    try { window.localStorage.setItem(clave(userId), '1') } catch { /* sin almacenamiento: se oculta igual en esta visita */ }
  }

  return (
    <aside className={styles.aviso} role="note" aria-label="Modos del punto de venta" data-testid="aviso-modos">
      <Info size={16} className={styles.icono} aria-hidden="true" />
      <div className={styles.cuerpo}>
        <p className={styles.texto}>{texto}</p>
        <Link href="/configuracion" className={styles.enlace}>Configuración</Link>
      </div>
      <Button type="button" variant="ghost" size="sm" aria-label="Descartar aviso" onClick={descartar} data-testid="aviso-modos-cerrar">
        <X size={16} aria-hidden="true" />
      </Button>
    </aside>
  )
}
