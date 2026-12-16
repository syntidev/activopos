import { navPara, type NavNegocio } from '@/lib/catalog/nav'
import type { EnlacePie } from './Pie'

/** Pie del 360: SOLO de lib/catalog/nav.ts (fuente única). Las acciones buscar/info abren su panel en la misma pantalla. */
export const piePublico = (nav: NavNegocio): EnlacePie[] =>
  navPara('pie', nav).map(l => ({ id: l.id, etiqueta: l.etiqueta, ruta: l.ruta, accion: l.accion ?? null }))
