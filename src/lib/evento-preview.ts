import { createHmac, timingSafeEqual } from 'crypto'

/**
 * Vista previa del sitio del evento para el dueño: enlace firmado (HMAC-SHA256), válido 7 días y revocable.
 * Formato: `<eventoId>.<expira>.<version>.<firma>`. Revocar = subir Evento.preview_version: los enlaces viejos dejan de coincidir.
 * La clave sale del secreto del servidor con separación de dominio, así una firma de aquí no sirve como JWT.
 */
export const VISTA_PREVIA_DIAS = 7
export const VISTA_PREVIA_PARAM = 'vp'
const DIA_MS = 86_400_000

function clave(): Buffer {
  const secreto = process.env.JWT_SECRET
  if (!secreto) throw new Error('[ActivoPOS] JWT_SECRET es obligatorio para firmar la vista previa')
  return createHmac('sha256', secreto).update('evento-vista-previa-v1').digest()
}

const firmar = (carga: string): string => createHmac('sha256', clave()).update(carga).digest('base64url')

/** Enlace firmado para este evento y esta versión; `ahora` solo se inyecta en pruebas. */
export function firmarVistaPrevia(eventoId: number, version: number, ahora: number = Date.now()): { token: string; expira: number } {
  const expira = ahora + VISTA_PREVIA_DIAS * DIA_MS
  const carga = `${eventoId}.${expira}.${version}`
  return { token: `${carga}.${firmar(carga)}`, expira }
}

/** true solo si la firma es válida, no venció, es de ESTE evento y la versión sigue vigente. Nunca lanza por un token malformado. */
export function vistaPreviaValida(token: string | undefined, eventoId: number, versionActual: number, ahora: number = Date.now()): boolean {
  if (!token || token.length > 200) return false
  const partes = token.split('.')
  if (partes.length !== 4) return false
  const [id, expira, version, firma] = partes
  if (![id, expira, version].every(p => /^\d{1,15}$/.test(p))) return false
  if (Number(id) !== eventoId || Number(version) !== versionActual || Number(expira) <= ahora) return false
  const esperada = Buffer.from(firmar(`${id}.${expira}.${version}`))
  const recibida = Buffer.from(firma)
  return esperada.length === recibida.length && timingSafeEqual(esperada, recibida)
}
