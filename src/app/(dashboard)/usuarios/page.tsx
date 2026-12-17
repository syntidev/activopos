import { redirect } from 'next/navigation'

/**
 * Usuarios vive en Configuración › Equipo y accesos (una sola sección con todas las funciones: crear, editar,
 * activar/desactivar, eliminar, PIN de tableta y todos los roles). Esta ruta se conserva para enlaces y marcadores viejos.
 */
export default function UsuariosPage(): never {
  redirect('/configuracion?tab=equipo')
}
