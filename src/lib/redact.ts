/**
 * Redaccion de campos financieros por rol.
 *
 * El cajero no ve costos (regla sellada del proyecto, mismo criterio que
 * /api/finanzas/*): se despoja el campo en vez de bloquear el endpoint, porque
 * el cajero SI necesita el resto del payload para operar el POS.
 *
 * Vive aca y no inline en cada route porque el bug original fue justo ese: el
 * patron se escribio a mano en el GET de /api/sales y en /api/reports/sales, y
 * se olvido en el POST de sales y en los 3 endpoints de drafts. Un helper
 * compartido hace que el proximo endpoint que devuelva `items` no repita la
 * omision.
 */

/** Quita `cost_per_unit_usd` de cada item. El tipo de salida refleja la omision. */
export function redactItemCosts<T extends { cost_per_unit_usd: unknown }>(
  items: T[]
): Omit<T, 'cost_per_unit_usd'>[] {
  return items.map(({ cost_per_unit_usd, ...item }) => item)
}

/**
 * Envuelve la respuesta justo antes del NextResponse.json: despoja los costos
 * si el rol no puede verlos (cajero, mesero y demás roles restringidos: ver
 * canSeeCosts), devuelve la venta intacta a admin y super_admin.
 */
export function redactSaleForRole<T extends { items: { cost_per_unit_usd: unknown }[] }>(
  sale: T,
  role: string
): T | (Omit<T, 'items'> & { items: Omit<T['items'][number], 'cost_per_unit_usd'>[] }) {
  if (canSeeCosts(role)) return sale
  const { items, ...rest } = sale
  return { ...rest, items: redactItemCosts(items) }
}

/**
 * Productos e inventario: solo admin y super_admin ven costo, utilidad y proveedor.
 * Cualquier otro rol (cajero y los restringidos) los recibe en null; el resto del payload no cambia,
 * porque el POS sí necesita el producto para vender.
 */
export function canSeeCosts(role: string): boolean {
  return role === 'admin' || role === 'super_admin'
}

/** Claves de T que admiten null (solo esas se pueden redactar sin mentir en el tipo). */
type NullableKeys<T> = { [P in keyof T]: null extends T[P] ? P : never }[keyof T]

/** Pone en null las claves indicadas (costo, proveedor…) si el rol no puede verlas. Conserva la forma del objeto. */
export function redactFields<T extends object, K extends NullableKeys<T>>(obj: T, keys: readonly K[], role: string): T {
  if (canSeeCosts(role)) return obj
  const out: T = { ...obj }
  for (const k of keys) (out as Record<K, null>)[k] = null
  return out
}
