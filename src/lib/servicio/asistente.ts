import { z } from 'zod'

/**
 * El asistente de servicio: quién habla en las tarjetas, los avisos del dueño y "Mi turno". El dueño elige una de tres
 * versiones en Configuración › Servicio (business.settings.servicio_tips.asistente_version) y, si quiere, le pone un
 * nombre propio (asistente_nombre) que reemplaza el de la versión manteniendo su tono.
 *
 * ÚNICO lugar del código con el nombre de una versión: el resto de la app dice "el asistente" o usa estas funciones.
 * Puro y sin red: sirve en el servidor y en el cliente.
 */

export const VERSIONES_ASISTENTE = ['antonio', 'sofia', 'asistente'] as const
export type VersionAsistente = typeof VERSIONES_ASISTENTE[number]
/** Cómo le habla al equipo: tú (cercano) o usted (formal). */
export type Trato = 'tu' | 'usted'
/** Género gramatical con que se nombra al asistente ("atento/atenta", "lo/la"). 'n' = neutro (masculino genérico). */
export type Genero = 'm' | 'f' | 'n'

export const NOMBRE_PROPIO_MAX = 20
export const VERSION_DEFECTO: VersionAsistente = 'antonio'

interface DefinicionAsistente {
  version:     VersionAsistente
  /** null = sin nombre propio ("el asistente"). */
  nombre:      string | null
  genero:      Genero
  trato:       Trato
  /** Cómo se ve la opción en Configuración. */
  titulo:      string
  descripcion: string
}

/** Las tres versiones. Valor por defecto: la primera (quien ya lo usa no nota ningún cambio). */
export const DEFINICION_ASISTENTE: Record<VersionAsistente, DefinicionAsistente> = {
  antonio:   { version: 'antonio', nombre: 'Antonio', genero: 'm', trato: 'tu', titulo: 'Antonio', descripcion: 'Cercano, tutea al equipo.' },
  sofia:     { version: 'sofia', nombre: 'Sofía', genero: 'f', trato: 'tu', titulo: 'Sofía', descripcion: 'Cercana, tutea al equipo.' },
  asistente: {
    version: 'asistente', nombre: null, genero: 'n', trato: 'usted', titulo: 'Asistente',
    descripcion: 'Neutro y formal: trata de usted y no tiene nombre propio. Ideal para tiendas.',
  },
}

/** El asistente ya resuelto (versión + nombre propio opcional): lo que viaja a la tarjeta, los avisos y "Mi turno". */
export interface Asistente {
  version: VersionAsistente
  nombre:  string | null
  genero:  Genero
  trato:   Trato
}

/** Nombre propio: letras (con acentos), espacios, punto, guion y apóstrofo; máx. 20. Vacío = el de la versión. */
export const nombrePropioSchema = z.string().trim()
  .max(NOMBRE_PROPIO_MAX, `El nombre admite hasta ${NOMBRE_PROPIO_MAX} caracteres`)
  .regex(/^[A-Za-zÀ-ÖØ-öø-ÿ .'-]*$/, 'El nombre solo admite letras, espacios, punto y guion')

export function resolverAsistente(version: VersionAsistente, nombrePropio = ''): Asistente {
  const d = DEFINICION_ASISTENTE[version] ?? DEFINICION_ASISTENTE[VERSION_DEFECTO]
  const propio = nombrePropio.trim()
  return { version: d.version, nombre: propio || d.nombre, genero: d.genero, trato: d.trato }
}

export const ASISTENTE_DEFECTO: Asistente = resolverAsistente(VERSION_DEFECTO)

/* ── Voz: lo que dice el asistente según su trato y su género ── */

/** El texto en el trato del asistente: `v(a, 'Revisa', 'Revise')`. */
export const v = (a: Asistente, tu: string, usted: string): string => (a.trato === 'usted' ? usted : tu)
/** Cabecera de la tarjeta: su nombre, o "Asistente". */
export const nombreVisible = (a: Asistente): string => a.nombre ?? 'Asistente'
/** Sujeto de una frase: "Antonio sugiere…" / "El asistente sugiere…". */
export const quien = (a: Asistente, mayuscula = false): string => a.nombre ?? (mayuscula ? 'El asistente' : 'el asistente')
/** Complemento: "Encender a Sofía" / "Encender al asistente". */
export const aQuien = (a: Asistente): string => (a.nombre ? `a ${a.nombre}` : 'al asistente')
/** Posesivo: "sugerencias de Sofía" / "sugerencias del asistente". */
export const deQuien = (a: Asistente): string => (a.nombre ? `de ${a.nombre}` : 'del asistente')
/** Pronombre de objeto: "apágalo" / "apágala". */
export const pronombre = (a: Asistente): 'lo' | 'la' => (a.genero === 'f' ? 'la' : 'lo')
/** Adjetivo con género: `conGenero(a, 'atento', 'atenta')`. */
export const conGenero = (a: Asistente, masculino: string, femenino: string): string => (a.genero === 'f' ? femenino : masculino)

/** Cómo se presenta (vista previa de Configuración): nombre, trato y género en una línea. */
export function presentacion(a: Asistente): string {
  const atento = conGenero(a, 'atento', 'atenta')
  if (a.trato === 'usted') {
    return a.nombre
      ? `Buen día. Soy ${a.nombre}, su asistente. Estoy ${atento} a sus clientes y le recuerdo lo que corresponde.`
      : `Buen día. Soy su asistente de servicio. Estoy ${atento} a sus clientes y le recuerdo lo que corresponde.`
  }
  return `¡Hola! Soy ${a.nombre ?? 'tu asistente'}. Estoy ${atento} a tus clientes y te recuerdo lo que toca.`
}
