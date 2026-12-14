/**
 * Formateador ÚNICO de bolívares para la carta y sus mensajes de WhatsApp: formato venezolano `Bs. 920.536,83`
 * (punto de miles, coma decimal), el mismo del panel (`formatBs` de bcv.ts). Sin dependencias de servidor: lo pueden importar componentes cliente.
 */
export const fmtBsNumero = (n: number): string => n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const fmtBsTexto = (n: number): string => 'Bs. ' + fmtBsNumero(n)
