/** Teléfono venezolano legible: "04143954211" o "584143954211" → "+58 414-395-4211". Si no calza con el formato, se devuelve tal cual. */
export function formatTelefonoVE(raw: string | null | undefined): string {
  const original = (raw ?? '').trim()
  const digitos = original.replace(/\D/g, '')
  const nacional = digitos.startsWith('58') && digitos.length === 12 ? digitos.slice(2)
    : digitos.startsWith('0') && digitos.length === 11 ? digitos.slice(1)
    : digitos.length === 10 ? digitos
    : null
  return nacional ? `+58 ${nacional.slice(0, 3)}-${nacional.slice(3, 6)}-${nacional.slice(6)}` : original
}
