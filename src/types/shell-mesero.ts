/**
 * Lo que el shell mínimo del rol `mesero` (MeseroShell, variante 'mesero') entrega a la pantalla /mesero: en la tableta no hay
 * cinta propia del shell, así que quien atiende y "Salir" / "Cambiar de usuario" viven en la barra navy del Modo mesero.
 */
export interface SalidaShellMesero {
  /** Nombre de quien atiende (la sesión). */
  usuario: string
  /** "Cambiar de usuario" en la tableta del local (cierra sola por inactividad); "Salir" en cualquier otro equipo. */
  texto:   'Salir' | 'Cambiar de usuario'
  salir:   () => void
}
