/**
 * Unidad que acompaña la cantidad en el ticket (HTML y ESC/POS): "0,5 kg × nombre".
 * Solo lo que se mide (peso, largo, volumen); por unidad no lleva nada ("2× nombre").
 * Un producto por peso sin etiqueta propia (o con la de por defecto "und") imprime "kg".
 */
export function ticketQtyUnit(saleMode: string, unitLabel: string | null): string | null {
  if (saleMode !== 'weight' && saleMode !== 'length' && saleMode !== 'volume') return null
  if (saleMode === 'weight' && (!unitLabel || unitLabel === 'und')) return 'kg'
  return unitLabel || null
}
