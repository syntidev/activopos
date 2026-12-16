---
target: modo caja + Nueva
total_score: 25
p0_count: 0
p1_count: 2
timestamp: 2026-12-16T18-27-29Z
slug: src-components-pos-cuentas-cuentaslista-tsx
---
## Critique — Modo Caja «+ Nueva» (antes del cambio, origin/main f87757a)

| # | Heurística | Nota | Hallazgo |
|---|---|---|---|
| 1 | Visibilidad del estado | 2 | Tras «+ Nueva» nada cambia donde el cajero mira (columna izquierda); la cuenta aparece a la derecha como «Sin etiqueta». |
| 2 | Lenguaje del mundo real | 3 | «Mesa / nombre / Para llevar» es el vocabulario de la sala. |
| 3 | Control y libertad | 2 | No hay forma de cancelar «Nueva»: crea o reutiliza una cuenta sin preguntar. |
| 4 | Consistencia | 3 | Botón y chips de la librería; el campo de etiqueta vive solo en el panel derecho. |
| 5 | Prevención de errores | 2 | Se puede abrir «Mesa 4» dos veces sin aviso. |
| 6 | Reconocer antes que recordar | 3 | Atajo «Para llevar» existe, pero lejos del gesto. |
| 7 | Flexibilidad / eficiencia | 2 | Sin atajo de teclado para abrir cuenta; 3 gestos (Nueva → lápiz → escribir) en dos esquinas opuestas. |
| 8 | Estética minimalista | 3 | Limpio, tokens POS consistentes. |
| 9 | Recuperación de errores | 3 | `exigirEtiqueta` pide nombre al cobrar/espera. |
| 10 | Ayuda | 2 | El botón no anuncia qué hace ni su atajo. |
| **Total** | | **25/40** | Aceptable, con fricción en el flujo más repetido del turno. |

**Anti-patrones / AI slop:** ninguno (detector: 0 hallazgos en ModoCaja.tsx, CuentasLista.tsx, NuevaCuenta.tsx).

### Prioridades
- **[P1] Locus de atención roto:** el botón está arriba a la izquierda y la acción que provoca (nombrar) ocurre arriba a la derecha. Fix: campo «Mesa o nombre…» bajo el botón, con foco.
- **[P1] Duplicados silenciosos:** dos «Mesa 4» abiertas confunden cobro y comanda. Fix: aviso en línea + «Abrir Mesa 4».
- **[P2] Sin salida:** Esc debe cerrar sin crear.
- **[P2] Eficiencia:** tecla N fuera de un campo de texto; documentada en el tooltip.
- **[P3] Feedback de creación:** la nueva fila debe destacarse un instante.

### Personas
- **Alex (power user / cajero en hora pico):** sin teclado para abrir cuenta; obligado a cruzar la pantalla.
- **Casey (móvil 390):** tras «Nueva» salta a Productos; para nombrar debe ir a la pestaña Cuenta y tocar el lápiz.

## Polish + audit (después)
- A11y 4 · Performance 4 · Theming 4 (token nuevo `--pos-resalte-ms`, cero hex) · Responsive 4 (390/768/1440 sin desborde, campo en la mitad superior con teclado) · Anti-patrones 4.
- Polish: sin panel tintado anidado (evita tarjeta-en-tarjeta), «Crear» a la altura del campo (md), pista «Enter crea · Esc cancela» oculta en pantallas táctiles, movimiento reducido sin pulso.
