# REPORTE NUBE — Configuración UX (CLI-B) · 2026-12-16

Rama `feat/configuracion-ux` desde `origin/integracion/2026-12-16c` (f9fa220). Sin merge ni deploy.
Negocios de prueba propios: `zz-config-ux` (premium) y `zz-config-ux-carta` (carta), creados por slug en `activopos_cloud_tmp`. Nada toca 33, 55 ni 87.

## Veredicto honesto primero
**Alcance cubierto: parcial.** El prompt pide el recorrido completo de TODAS las pestañas. Esta corrida entrega:
- la auditoría completa (tabla y capturas "antes" de las 28 pestañas, premium y carta, a 1440 y 390);
- el caso de referencia **Marcas** completo;
- **Colecciones** y **Envíos** con el mismo patrón;
- **SEO y Analítica** pasa a BarraGuardar.

**No se tocaron** General, Empresa, Impresión, Medios de Cobro, Tema Visual, Landing, Usuarios, Notificaciones, Módulos ni Kit/Evento/Restaurante. La tabla "Pendiente" de abajo dice qué hace falta en cada una. No reporto como hecho lo que no hice.

## 1. Auditoría (antes)
Capturas: `.doc/configuracion-ux/antes/{premium|carta}-<pestaña>-{1440|390}.png`

| Pestaña | Visible cuándo | Controles | Casillas/interruptores | Guardado | Duplicado o confuso | No le importa al dueño |
|---|---|---|---|---|---|---|
| General | siempre | ~22 | 2 + radio | **Mixto**: 5 botones Guardar (límite, tasa, PIN, descuento, contraseña) + instantáneos | Una misma card mezcla Tasa, PIN y Modificación de precios. «Modo Caja restaurante» se confunde con el módulo «Caja» | Cambiar contraseña (es del usuario, no del negocio) |
| Empresa | siempre | ~20 + horario | 1 + radio | 2 botones (global + «Guardar horario») | **Horario duplicado** (`catalog_hours` en texto + HorarioSemanal). Moneda del catálogo choca con Cobro y precios. La card «Catálogo público» está en el grupo Negocio | — |
| Impresión | siempre | ~26 | 16 | Mixto: 1 botón + instantáneos + localStorage | **Ancho de papel duplicado** (`ticket_format` y ancho térmico). El pie y el encabezado se guardan de forma distinta | QZ Tray, codepage |
| Medios de Cobro | siempre | ~45 | N + dispositivos | Mixto: instantáneo + 3 modales + «Guardar Datos de Cobro» | Zelle, Binance y Pago Móvil aparecen como método y otra vez como bloque de datos, sin vínculo. Financiadora se cruza con Financiamiento y Cashea | Serial y nro. de comercio del POS, red USDT |
| Cobro y precios | siempre | ~14 | 4 + N | 1 global | Cashea duplica Financiamiento (Tema). La «Plantilla del catálogo» está fuera de lugar | Plantilla |
| Envíos | no carta | 9 × N | 2 × N | **Guardar por card** | Orden como número escrito a mano | Código, Orden |
| Carta | carta | ~20 | 1 | Instantáneo + Guardar horario | Logo y portadas duplicados con Empresa y Tema | — |
| Tema Visual | no carta | ~35 | 4–5 | **6 botones**; «Guardar tema» está bajo 10 cards que no guarda | Financiamiento duplica Cashea. Sinónimos, páginas legales y franja no son tema | Guía Garmin (solo OnBike), `catalogo_v2` (flag de despliegue) |
| Landing | premium | por sección | 0 | Guardar por card | Muestra tipos crudos sin etiqueta | Retraso, video |
| Colecciones | premium | 4 × N + form | 1 × N | Instantáneo + form | No se ve que la cartelera es exclusiva | Slug |
| Marcas | premium | **8 × N** | ojo × N | **Guardar por card** | Término obligatorio y sin explicar | Término |
| Identidad web | plan catálogo | 6 | 0 | Instantáneo + 1 botón | — | Favicon |
| SEO y Analítica | plan catálogo | 4 | 0 | 1 botón | SEO del Kit va aparte | GA4, GSC |
| Kit 200K | `reservas_enabled` | ~12 | 2 | BarraGuardar ✓ | SEO propio | — |
| Evento | `evento_enabled` + admin | muchos | varios | Por bloque | Es operativo (cobranza) dentro de Configuración | — |
| Restaurante | `restaurante_enabled` | subnav 4 | varios | Mixto | — | Minutos de alerta |
| Módulos | siempre | ~10 | ~10 | Mixto | El módulo «Caja» reescribe `caja_mode` | Flags de plan |
| Notificaciones | siempre | 1 | 0 | Acción | **No hay lista de eventos**: solo es el permiso push | — |
| Tu Plan | siempre | — | 0 | Solo lectura | — | — |
| Usuarios | siempre | activo × N + modal | N | Instantáneo + modal | No se puede editar rol ni clave, ni eliminar | — |

**Navegación:** Kit 200K solo con `reservas_enabled` y Evento solo con `evento_enabled` y rol admin: **verificado** en `page.tsx` y `ConfiguracionView.tsx`. En carta se ocultan Tema, Landing, Colecciones, Marcas y Envíos. No hay pestañas vacías.

## 2. Qué cambió

### Marcas (caso de referencia)
- Grilla de cards compactas: logo circular o inicial, nombre, término en gris, badge «Oculta».
- Columnas: **4 a 1440, 3 en tablet, 2 a 390**. La card mide ≤160 px (verificado en el spec).
- Buscador con la búsqueda híbrida del proyecto (`matchesSearch`): parcial, sin mayúsculas ni acentos, AND entre palabras y OR entre nombre y término.
- «Agregar marca» en el encabezado. En móvil va como botón junto al buscador.
- Edición en **Modal** (nombre, término e imagen). El término ahora es opcional para el dueño: si queda vacío se usa el nombre. La API no cambió.
- Ojo, flechas y eliminar se guardan **al instante**, con toast. El menú ⋯ tiene Editar y Eliminar (con confirmación).
- En móvil las flechas pasan al menú ⋯ («Mover antes / después»), porque 4 botones de 44 px no caben en media pantalla.
- Reordenar re-numera 0..n y guarda solo las marcas que se movieron. Esto corrige los órdenes duplicados que podía dejar el swap anterior.
- Con búsqueda activa no se puede reordenar (se avisa en pantalla).
- **No queda ningún botón Guardar por card.**

### Colecciones
- Misma grilla, buscador y Modal (crear y editar).
- La estrella marca la cartelera y se guarda al instante. El badge dice «Cartelera del momento», o «necesita 5 productos» si faltan.
- «Slug» pasa a llamarse «Enlace», con ayuda en lenguaje claro.
- **Sin ojo ni flechas, a propósito.** En el modelo, `active=false` ES el borrado (soft delete) y `GET /api/collections` filtra `active:true`: un ojo haría desaparecer la colección sin forma de traerla de vuelta. Tampoco hay columna de orden.

### Envíos
- Grilla, buscador y Modal (nombre, tipo, instrucciones, «Pide la oficina» como FilaSwitch, código solo al crear).
- El código se arma solo a partir del nombre.
- Activo (ojo) y orden (flechas) se guardan al instante.
- Se acabó el «Guardar por card» y el campo numérico «Orden».

### SEO y Analítica
- Las 2 cards quedan en 2 columnas.
- **BarraGuardar** fija abajo, que solo aparece con cambios («Cambios sin guardar»).

### Común
- `tabs/Entidades.module.css`: estilos compartidos de las listas de entidades (no se duplican entre pestañas).
- Usos sueltos en `check-ui`: **692 → 682**. Se agregó 1 `ui-ok` justificado (select nativo de Tipo en Envíos, que ya existía).

## 3. Antes → después, ajuste por ajuste (pestañas tocadas)
| Ajuste | Antes | Después | Escribe |
|---|---|---|---|
| Marca › nombre | Input inline + Guardar de la card | Modal › Nombre | PATCH/POST `/api/brands` `name` |
| Marca › término de búsqueda | Input inline obligatorio | Modal › «Buscar sus productos por» (vacío = nombre) | `search_term` |
| Marca › imagen | ImageField inline | Modal › Logo | `image_url` |
| Marca › visible | Ojo instantáneo | Ojo instantáneo + toast | `visible` |
| Marca › orden | ↑↓ instantáneo | ←→ instantáneo (en móvil desde el menú ⋯) | `order` |
| Marca › eliminar | Papelera + confirmación | ⋯ › Eliminar + confirmación | DELETE |
| Marca › agregar | Botón al final de la lista | Botón en la cabecera (móvil: junto al buscador) | POST |
| Colección › nombre, año, portada | Formulario debajo de la lista | Modal | PATCH/POST `/api/collections` |
| Colección › slug | Input «Slug» | Modal › «Enlace» (fijo al editar) | `slug` (solo al crear) |
| Colección › cartelera | Interruptor por card | Estrella instantánea | `is_cartelera_activa` |
| Colección › eliminar | Papelera | ⋯ › Eliminar | DELETE (soft) |
| Envío › código | Input al crear | Modal, se arma solo (solo al crear) | `code` |
| Envío › nombre, tipo, instrucciones | Inline + Guardar por card | Modal | `label`, `kind`, `instructions` |
| Envío › pide oficina | Interruptor inline | FilaSwitch en el Modal | `requires_branch` |
| Envío › activo | Interruptor + Guardar | Ojo instantáneo | `active` |
| Envío › orden | Input numérico + Guardar | ←→ instantáneo | `sort_order` |
| Envío › eliminar | Botón en la card | ⋯ › Eliminar | DELETE (409 si tiene pedidos, igual que antes) |
| SEO › 4 campos | Botón Guardar fijo al final | BarraGuardar solo con cambios | PATCH `/api/config/seo-analitica` |

No se eliminó ningún ajuste.

## 4. Pruebas
- `tests/configuracion-ux.spec.ts` (9 tests) cubre:
  - pestañas sin errores de consola (premium y carta);
  - grilla de Marcas: 4 columnas a 1440, 2 a 390, sin desborde, card ≤160 px;
  - Marcas: buscar, agregar, editar en modal, reordenar, ocultar y eliminar, con verificación en la DB y tras recargar;
  - BarraGuardar de SEO: guarda y persiste;
  - el ojo de Marcas guarda al instante;
  - Colecciones y Envíos de punta a punta en la DB.

  **3 corridas verdes: 9/9, 9/9, 9/9.**
- Regresión: `configuracion-sin-sql`, `config-carta`, `cobro-precios`, `catalogo-nav-unica` y `seo-analitica` (panel) en verde. Fallos que no vienen de esta rama:
  - `landing-comunidad` es inestable: también falla en la base f9fa220, cada vez en un test distinto.
  - `marcas-busqueda` y `vitrina-marca` dependen del negocio 80 / boutique-demo, que no existe en la base de la nube.
  - `seo-analitica:112` (canonical del dominio de prueba) es del catálogo público, no del panel.
  - `configuracion-sin-sql:75` falló 1 vez y pasó en la reejecución (inestable con el servidor de desarrollo).
- `npx tsc --noEmit` = 0 · `npm run build` **EXIT_REAL=0**.
- Capturas "después": `.doc/configuracion-ux/despues/`. Regenerar con `CAPTURAS=despues … npx playwright test configuracion-ux-capturas`.

## 5. Pendiente (por pestaña, para la próxima corrida)
| Pestaña | Qué falta según la regla |
|---|---|
| General | Pasar de 5 botones a 1 BarraGuardar. Separar Tasa / PIN / Precios. Llevar la contraseña a «Mi cuenta» |
| Tema Visual | Pasar de 6 botones a 1 BarraGuardar. Llevar sinónimos, franja, ficha y páginas a «Opciones avanzadas» |
| Empresa | Unificar el horario duplicado (decisión de Carlos: ¿se queda `carta_hours` o `catalog_hours`?) |
| Impresión | Unificar el ancho de papel duplicado (decisión de Carlos) |
| Medios de Cobro | Solo layout. Espera a `fix/lote-deuda-1216` para no chocar |
| Landing | Secciones como grilla de cards con edición en Modal (hoy guarda por card) |
| Usuarios | Grilla y buscador. Editar rol y clave necesita API (CLI-A) |
| Notificaciones | No es una lista: solo es el permiso push. No aplica el patrón |
| Colecciones | Ocultar y reordenar necesitan columnas `visible` y `order` (CLI-A + migración) |
| Navegación | Ordenar por frecuencia de uso: sin datos de uso, sería inventar. Pido el orden a Carlos |
| «Opciones avanzadas» | `ResumenContraible` del kit se abre siempre en escritorio (es para KPI): hace falta un componente contraíble cerrado por defecto |

## 6. Fuera de alcance (1 línea cada uno, NO corregido)
- Módulos › Restaurante: el tenant puede encender `restaurante_enabled` (`POST /api/restaurante/activacion`). CLAUDE.md dice que ese flag es del super-admin.
- En dev (React StrictMode) las pestañas que cargan con `useEffect` sin cancelación pueden pisar lo que el usuario escribe con la segunda carga. Se corrigió en las 3 pestañas tocadas; el resto queda igual.
