import {
  BadgePercent, BellRing, ChefHat, ClipboardList, Coins, Globe, HandCoins, Link2, MessageSquareHeart, Printer, QrCode, Split, Tablet,
  type LucideIcon,
} from 'lucide-react'
import type { IconoNovedad } from '@/types/landing-novedades'

/** Ícono de cada punto de las secciones nuevas (el contenido en lib/ solo guarda el nombre). */
export const ICONO_NOVEDAD: Record<IconoNovedad, LucideIcon> = {
  cuentas:   ClipboardList,
  tableta:   Tablet,
  cocina:    ChefHat,
  antonio:   BellRing,
  opinion:   MessageSquareHeart,
  ticket:    Printer,
  moneda:    Coins,
  mixto:     Split,
  descuento: BadgePercent,
  credito:   HandCoins,
  enlace:    Link2,
  dominio:   Globe,
  qr:        QrCode,
}
