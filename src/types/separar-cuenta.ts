// Separar cuenta: elegir qué líneas (y cuánto de cada una) salen de una cuenta y cuáles se quedan.
// Lo usan el Modo Caja (borradores del POS) y las cuentas de Mesas con el MISMO componente (components/cuentas/SepararCuenta).

/** Línea genérica que el componente sabe repartir; no sabe si viene de un borrador o de una mesa. */
export interface LineaSeparable {
  id:         string
  nombre:     string
  /** Extras, modificadores y nota del plato: viajan con él. */
  detalle?:   string
  cantidad:   number
  /** Precio por unidad (o por kg) con extras y descuento de la línea ya incluidos. */
  precio_usd: number
  por_peso:   boolean
  /** true = solo se mueve completa (p. ej. un plato con extras que no se reparten por unidad). */
  entera?:    boolean
}

/** Cuánto de cada línea sale (id → cantidad). Lo que falta para la cantidad original se queda. */
export type RepartoSalida = Record<string, number>

/** Otra cuenta abierta a la que se puede pasar lo que sale. */
export interface CuentaDestino { id: string; etiqueta: string }

/** Qué hacer con lo que sale. Cada sitio (Modo Caja, Mesas) pasa solo las acciones que soporta. */
export interface AccionesSeparar {
  cobrar?: (salida: RepartoSalida) => void
  nueva?:  (salida: RepartoSalida, etiqueta: string) => void
  otra?:   { cuentas: CuentaDestino[]; elegir: (salida: RepartoSalida, destino: CuentaDestino) => void }
}

/* ── API del Modo Caja: POST /api/pos/cuentas/[id]/separar ── */

export interface SepararLineaInput { item_id: number; quantity: number }

export interface SepararCuentaInput {
  lineas:    SepararLineaInput[]
  destino:   'nueva' | { draft_id: number }
  etiqueta?: string
}
