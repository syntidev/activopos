# Qué quedó fuera del módulo Restaurante (R1–R5)

26 Nov 2026 · Lo que NO está construido, dicho sin adornos, para que nadie lo prometa.

## Decisiones de alcance (acordadas)

| Fuera | Por qué | Qué hay en su lugar |
|---|---|---|
| **Impresión térmica por estación** | el driver de impresión por estación no entró en R1–R5 | el KDS en pantalla; el recibo de la venta imprime como siempre (con mesa, mesonero y propina) |
| **Reservas de mesa con calendario** | las reservas del módulo `Reserva` son de otro dominio (kits con tallas) | marca manual "reservada" en la mesa, con nombre, teléfono y hora |
| **Cargo por servicio propio del módulo** | decisión de Carlos: no | el cargo global del POS (`/api/sales/[id]/cargo`) sigue disponible para el cajero; la propina es aparte y voluntaria |
| **Ruteo de pedidos de WhatsApp/catálogo a estaciones** | acordado: el KDS actual sigue igual para esos pedidos | conviven: pedidos normales en el KDS de siempre (`/kds?vista=pedidos`), mesas por estación |

## Límites de esta versión

- **Dividir con cantidades fraccionarias en pantalla.** El servidor ya lo acepta (`quantity` con 3 decimales por ítem en `POST /cuentas/[id]/dividir`),
  pero la pantalla asigna líneas completas a cada subcuenta. Para compartir un plato entre dos subcuentas hoy se usan "partes iguales".
- **Máximo 10 pagos por venta** (límite de `/pay`). Partes iguales llega a 10; más comensales pagando por separado se resuelven dividiendo por ítems.
- **Tope de 10 usuarios** por negocio en el plan Operación: mesoneros y cocineros cuentan.
- **Variantes y stock por modificador** no se manejan en la cuenta de mesa: el modificador suma precio, no descuenta inventario propio.
- **Propina**: se registra después de cobrar, sin tope de porcentaje configurable (máximo: el total de la venta), mínimo $0.01 tras redondear.
  Se registra dentro de una transacción con la venta bloqueada: dos propinas simultáneas no duplican ni superan el total. Si se anula la venta,
  la propina **se sigue contando** en el efectivo esperado de caja (`cashTipTotals`) y en el reporte de propinas por mesonero (`tipsByWaiter`):
  ya se entregó y el dinero quedó en el cajón. El historial de caja la acota al turno (`opened_at`..`closed_at`).
- **Cuenta cerrada con ítems sin cobrar (auditoría M3)**: si después de cerrarla se anula una venta pagada, la cuenta sigue `closed` y la mesa
  `por_limpiar` (no se cambian estados). El plano muestra una alerta ("Limpiar mesa · revisar cobro") en la cola "Para hacer ahora". Quien
  anuló la venta decide: reabrir la cuenta (admin) y cobrar de nuevo.
- **Cierre de cuentas pagadas (M2) — el GET del plano puede cerrar cuentas**: si `/pay` cobró y el navegador nunca llamó a `/sincronizar`, la
  lectura del plano (`GET /api/restaurante/mesas` y la página) y de la lista de cuentas (`GET /api/restaurante/cuentas`) cierra solas las cuentas
  `bill_requested` con todas sus ventas pagadas (reconciliación perezosa, idempotente, hasta 20 por lectura). Es un GET con escritura, a propósito;
  cualquier rol que lea el plano lo dispara, incluido el mesonero. `/pay` no se toca.
- **Mesonero**: solo junta o transfiere cuentas donde él es el mesonero (403 si no). Cajero y administrador, cualquiera. Transferir a una mesa
  reservada o por limpiar pide confirmación (el servidor responde 409 `NEEDS_TABLE_CONFIRM` hasta recibir `confirm: true`) y quita la marca.
- **Partes iguales**: se reparten en centavos enteros (el resto de a 1 centavo a las primeras partes). Si el total en centavos es menor que el
  número de partes responde 422 y no deja ninguna venta creada.
- **Devoluciones de ventas de mesa (B4, solo reportado)**: `/api/returns` calcula el reembolso por `price_per_unit_usd × qty`, no desde el
  `subtotal_usd` de la línea. En el residual de una división (la porción que completa una línea toma el residual de centavos) el subtotal puede
  diferir del precio unitario × cantidad en centavos, así que un reembolso de esa porción puede salir unos centavos distinto de lo cobrado. No se cambió.
- **Cobro de otro cajero**: `/pay` solo deja cobrar a quien creó la venta (o a quien tiene su caja); si el cajero A genera el cobro y el B intenta pagarlo, recibe 403.
- **Una cuenta con cobros no se edita**: para cambiar ítems un admin la reabre (cancela los cobros pendientes; las ventas pagadas se anulan primero en el POS).
- **Juntar cuentas** exige el mismo modo de precio y que ninguna tenga cobros. No se puede separar después.
- **Sin tiempo real por WebSocket**: sondeo con cursor (KDS cada 3 s, plano 5 s, cuenta 4 s). Si un negocio supera ~10 pantallas, pasar a SSE.
- **Reportes**: rango máximo de 366 días; rotación y tiempos se calculan sobre cuentas cerradas y comandas listas del rango.

## Pendiente de verificación (no bloquea, pero no se afirma)

- Specs de **Pedidos y Caja** de `main` y los `planes-v2*.spec` no corren con la base de este entorno (usan el tenant 80 y datos de otra carpeta).
- `test:consistency` se corrió en un tenant propio (101): 115/115. En el negocio 87 falla por saldos acumulados, ajeno al módulo.
- Hueco de `main`: `Sale.cargo_pct` sin migración (ver `CHECKLIST_Deploy_VPS.md`).
