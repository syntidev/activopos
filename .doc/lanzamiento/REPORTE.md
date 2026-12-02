# Lanzamiento de planes y de Cocina en pantalla — reporte (1 dic 2026)

> **Actualización — modelo de nombres aprobado:** Gratis (Probar) / Negocio Activo (Manejar) / Operación (Coordinar) / complemento "Cocina en pantalla" ($8); el módulo Restaurante se muestra como "Salón y mesas". Solo textos visibles; claves de DB, rutas y código no cambian. Fuente única: `PLAN_DISPLAY`, `PLAN_VERB`, `PLAN_FRASE`, `ADDON_DISPLAY`, `MODULE_DISPLAY` en `src/lib/plan-limits.ts`. "Entrada" ya no existe en ningún texto público (lo comprueba `lanzamiento-kds.spec.ts`). Donde abajo diga "KDS", "add-on", "Entrada" o "Restaurante", léase con esos nombres. Capturas regeneradas con los nombres nuevos.

Agente CLI-B · rama `feat/lanzamiento-planes-kds` (desde `origin/main` 5260dc4) · **sin merge a main** · **sin deploy**.
Capturas en esta carpeta. Esperando la aprobación visual de Carlos.

## 1. Publicación de precios y montos de clientes actuales

`PRICES_PUBLISHED = true` (`src/lib/plan-limits.ts`). Gratis $0 · Entrada $29 · Operación $39 · add-on KDS $8 (`WORKING_PRICES`, único lugar editable).

**Al probar el flag salió que algo cambiaba** (panel del cliente y modal admin leían `BILLING_CYCLES`): se paró y se reportó; Carlos decidió el criterio A2 y se implementó:

| Lugar | Qué ve | Archivo |
|---|---|---|
| Panel del cliente (Configuración › Tu Plan) | `legacy_price` → tabla de $19/$50/$90/$156; sin la marca → $29 | `TabPlan.tsx` (`cyclesFor`), `api/plan/route.ts` (devuelve `legacy_price`) |
| Modal admin al aprobar factura | igual, según la marca del negocio de la factura | `InvoiceReviewModal.tsx`, `api/admin/invoices/[id]/route.ts` |
| `UpgradeModal` | no muestra montos (verificado) | — |
| Bot de ayuda del dashboard | se le quitó el monto (lo ven clientes actuales); remite a Configuración › Plan | `(dashboard)/ayuda/page.tsx` |
| Web pública, `/planes`, JSON-LD, `llms*.txt` | **siempre $29/$39/$8** | leen `BILLING_CYCLES` / `WORKING_*` |
| Cobro real | no cambia: `Invoice.amount_usd` es un dato guardado, no se calcula desde plan-limits | — |

- `plan-limits.ts`: `LEGACY_BILLING_CYCLES` (tabla vieja), `isLegacyPrice(settings: unknown): boolean` (cero `any`; solo `legacy_price === true`), `cyclesFor(plan, legacy)`.
- Spec en el 217 (`tests/lanzamiento-kds.spec.ts`): sin la marca el panel muestra $29, con la marca $19; `/api/plan` y `/api/admin/invoices/[id]` devuelven la marca; la web pública y `llms*.txt` muestran $29 en ambos casos. Capturas: `tu-plan-vigente-29-1280.png`, `tu-plan-legacy-19-1280.png`.

### ⚠ Antes del deploy (requiere autorización de Carlos; NO se ejecutó)
Ningún tenant existente tiene hoy `settings.legacy_price`. Hasta marcarlos, **todos los Negocio Activo actuales verían $29 en su panel**. Hay que marcarlos por script/SQL antes de publicar, por ejemplo (solo ilustrativo, revisar y respaldar antes):
`UPDATE businesses SET settings = JSON_SET(COALESCE(settings, '{}'), '$.legacy_price', TRUE) WHERE catalog_plan = 'negocio_activo' AND id IN (<ids acordados>);`
Ninguna API de tenant escribe la marca.

## 2. Qué se afirma del KDS y dónde está respaldado

Texto en un solo archivo: `src/lib/kds-oferta.ts`. **Hallazgo de alcance:** el add-on KDS en Entrada da el KDS de pedidos (`KdsLegacy`); el KDS **por estación** exige el módulo Restaurante (Operación). Por eso las afirmaciones de estaciones/cursos/etc. van solo en Operación, no en el add-on (`kds/page.tsx:17-19`; add-on solo sobre plan de pago: `lib/entitlements.ts:59`).

### Add-on «Cocina en pantalla (KDS)» ($8, sobre Entrada)
| Afirmación | Respaldo |
|---|---|
| Los pedidos enviados a cocina aparecen en una pantalla de cocina | `kds/KdsLegacy.tsx:243-244` (`send_to_kds=true`) |
| Pasa de Recibido a En preparación y a Listo con un toque | `KdsLegacy.tsx:40-43` (STATUS_FLOW), `:127` («Marcar listo»), `:169` |
| Cronómetro por pedido; naranja a los 45 min y roja a los 90 | `KdsLegacy.tsx:35-36`, `:65-66` (minutos); `kds-oferta.ts` los toma de constantes que el spec compara con el código |
| Suena un aviso con un pedido nuevo | `KdsLegacy.tsx:259` (`playBeep`) |
| Add-on solo sobre un plan de pago | `lib/entitlements.ts:59` |

### Operación: KDS por estación
| Afirmación | Respaldo |
|---|---|
| Comandas por estación; cada pantalla ve solo lo suyo | `kds/EstacionKds.tsx:274` (una pestaña por estación), `api/restaurante/ruteo/route.ts` |
| Color por urgencia: ámbar y rojo según minutos por estación (10 y 20 de entrada) | `EstacionKds.tsx:53, 80`; defaults `prisma/schema.prisma:367-368` |
| Cursos con «Disparar curso» | `EstacionKds.tsx:112`, `:239` (`/api/restaurante/kds/disparar`) |
| Anulados con motivo y «Visto» | `EstacionKds.tsx:106`, `:127` |
| Sin conexión: acciones en cola (hasta 20), se envían al volver | `EstacionKds.tsx:15` (`QUEUE_MAX`), `:230`, `:271` |
| Tiempos de espera/preparación/total por estación (p50 y p90) en reportes | `restaurante/reportes/ReportesView.tsx:131-141`, `lib/restaurante-reportes.ts:106-108` |

### Operación: Restaurante
| Afirmación | Respaldo |
|---|---|
| Plano del salón con áreas y mesas | `restaurante/mesas/PlanoSalon.tsx:50`, `api/restaurante/areas/route.ts` |
| Cuenta por mesa con modificadores y notas | `api/restaurante/cuentas/[id]/items/route.ts:25` (`modifier_ids`, `note`) |
| Dividir por ítems o en partes iguales | `api/restaurante/cuentas/[id]/dividir/route.ts:10-11` |
| Propinas por mesonero | `api/restaurante/propinas/route.ts:5`, `ReportesView.tsx:116-117` |
| Reportes: ventas por mesonero y por área, rotación | `ReportesView.tsx:113-114, 150-151` |

**No se afirma** (no demostrable o fuera de alcance según `.doc/restaurante/QUE_QUEDO_FUERA.md`): impresión térmica por estación, reservas con calendario, ruteo de pedidos de WhatsApp/catálogo a estaciones, cargo por servicio, notificación en tiempo real por WebSocket, "funciona sin internet" a secas (solo la cola de hasta 20 acciones del KDS por estación; el KDS de pedidos no la tiene). Nada fiscal (los specs lo comprueban con regex sobre el texto de la sección y de `/planes`).

El spec `lanzamiento-kds.spec.ts` compara las cifras del texto (45/90, 10/20, 20) con el código fuente y verifica que cada elemento citado exista: si el KDS cambia, el spec falla.

## 3. Web pública
- Portada: `KdsOferta` antes de «Planes» (`(marketing)/page.tsx`). `/planes`: la misma sección entre la escalera y la instalación, más la fila «Cocina en pantalla (KDS)» en la tabla (Gratis no · Entrada «Add-on $8.00» · Operación incluido) y tarjeta de Operación con KDS y Restaurante.
- USD y Bs juntos en formato sellado (`$8.00` / `Bs. 8,556.03`); la escalera de `/planes` se alineó al mismo formato (antes mostraba `31.015,62`).
- Imágenes: `public/marketing/kds/estacion.png` y `pedidos.png`, generadas por `tests/lanzamiento-kds-capturas.spec.ts` en el tenant 217 (ZZ B) con datos ficticios (Carla M, Pasta carbonara…), recortadas al tablero (sin menú ni cuenta). Cero datos de Café ConBike ni OnBike; el spec deja el 217 como estaba.
- CSS Modules + tokens (`KdsOferta.module.css`), cero Tailwind ni inline styles; 1280 y 375 sin scroll horizontal (verificado en el spec).

## 4. Consistencia (todo lee plan-limits.ts o kds-oferta.ts)
JSON-LD de la portada (ofertas de Operación y del add-on, FAQPage con la pregunta del KDS) · JSON-LD de `/planes` (producto del add-on) · `llms.txt` / `llms-full.txt` (Operación y add-on en `PLANS`, FAQ) · `/faq` (tres planes + «¿Necesito Operación para el KDS?» → No, add-on de $8 sobre Entrada) · FAQ de `/planes` · `help-content.ts` (FAQ del módulo y tope de la cola) · `sitemap.ts` (`lastmod` 2026-12-01).

## 5. Verificación
`tsc` 0 · `npm run build` EXIT 0 · `planes-publica` · `planes-v2-ui` · `planes-v2` (12/12) · `lanzamiento-kds` 13 ok + 1 `fixme` (ver abajo). Todo contra la copia local `activopos_kds` y solo en el tenant 217 (respaldado y restaurado; el estado final del 217 se comprobó).

## 6. Hallazgos y pendientes (no corregidos)
1. **Bug previo, panel admin (territorio de Opus, no tocado):** no existe `ToastProvider` en `(admin)`, así que abrir el modal de aprobar factura (y `/tickets/[id]`) lanza «useToast must be used inside ToastProvider». Por eso la verificación del modal admin se hace por API (`business.legacy_price`) y hay un `test.fixme` listo para activarse cuando se arregle.
2. **Entorno:** la base local `activopos` está atrasada respecto a main (sin tablas de restaurante ni `restaurante_enabled`); las pruebas de esta rama corren contra `activopos_kds` (`DB_NAME=activopos_kds TEST_DB=activopos_kds`). `planes-v2.spec.ts` apunta por defecto a `:3001` (otra carpeta); hay que pasar `E2E_BASE_URL`.
3. **Marca `legacy_price`**: falta marcar a los clientes actuales antes del deploy (sección 1).
4. **Nombres:** la web conserva «Negocio Activo» en portada/FAQ/JSON-LD/llms y «Entrada» en `/planes` (el nombre `LADDER_NAME` sigue sin aprobación final); no se renombró nada.
5. «Instalación desde $150» en `/planes` no muestra Bs (era así antes).
6. Las capturas `.doc/planes-publica/` se regeneraron con los valores publicados.

## 7. Corrección de portada (2 dic 2026)
La portada vende y lleva a `/planes`; el detalle (selector de ciclos, toggle de moneda, cards de Cocina en pantalla y capturas) vive solo allí.
- **Orden:** … Segmentos → Planes → Cocina en pantalla → Testimonios → CTA. Planes = 3 cards compactas (Probar / Manejar / Coordinar, Operación destacada), precio mensual en USD y Bs, un CTA por card, enlace «Ver todos los ciclos y detalles». Cocina en pantalla = franja de una frase + los dos precios en una línea + enlace a `/planes#cocina` (el `id="cocina"` existe en el detalle de `/planes`).
- **Alto de la portada:** 1280 px: 8213 → 6640 (−1573) · 375 px: 12561 → 10342 (−2219). Sin scroll horizontal en ambos.
- **Fondos en orden (1280 y 375 idénticos):** Hero navy · Dolor mkt-bg (A) · Pulso mkt-bg-alt (B) · Ticker A · Bento B · Segmentos A · **Planes B** · **Cocina A** · Testimonios fondo de página (transparente) · CTA B. Nunca dos consecutivas iguales.
- **Capturas:** `portada-antes-{1280,375}.png`, `portada-despues-{1280,375}.png` (página completa), `portada-planes-{1280,375}.png`, `portada-kds-{1280,375}.png` (franja).
- Se eliminó de la portada el slider, el toggle y la franja de métodos de pago de `PricingSection` (llevaba estilos en línea); CSS reescrito solo con tokens.
- **Rebase** sobre `origin/main` (2f77fef) sin conflictos. Con el `ToastProvider` del admin que trae main, el modal de aprobar factura ya abre: el `test.fixme` pasó a dos tests activos (sin la marca ve $29; con la marca ve $19) y quedan las capturas `modal-factura-*.png`. El hallazgo 1 de la sección 6 queda resuelto por main.
- **No corrido:** `restaurante-activacion.spec.ts`: su helper exige `DATABASE_URL` del `.env` en `activopos_kds` (el de esta carpeta apunta a `activopos`) y escribe en los negocios `zzkds-b..e`, que no son del 217.
