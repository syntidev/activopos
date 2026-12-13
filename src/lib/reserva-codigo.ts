import { createHash, randomInt } from 'crypto'

/** Sin O/0/I/1/L: el código se dicta por teléfono y se teclea a mano el día del retiro. */
export const ALFABETO_CODIGO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const LARGO_CODIGO = 6

export const generarCodigo = (): string =>
  Array.from({ length: LARGO_CODIGO }, () => ALFABETO_CODIGO[randomInt(ALFABETO_CODIGO.length)]).join('')

/** sha256(negocio:código): permite buscar por código/QR sin recorrer la tabla ni exponer el código en un índice. */
export const hashCodigo = (businessId: number, codigo: string): string =>
  createHash('sha256').update(`${businessId}:${codigo}`).digest('hex')

/** Lo que escribe o escanea el operador ("abc-234", " ABC234 ") → código válido o null. */
export function normalizarCodigo(raw: string): string | null {
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return c.length === LARGO_CODIGO && c.split('').every(ch => ALFABETO_CODIGO.includes(ch)) ? c : null
}

/** "V-12.345.678" y "v12345678" son la misma cédula. */
export const normalizarCedula = (raw: string): string => raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
