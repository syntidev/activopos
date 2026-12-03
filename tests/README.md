# Tests E2E (Playwright)

## Reglas de tenants

| Negocio | Qué es | Uso |
|---|---|---|
| **267 "ZZ D Pruebas"** (slug `zzd-pruebas`, admin 212, cajero 213) | Tenant propio de CLI-D | Todos los specs que escriben (ventas, cajas, productos, config). Helpers en `tests/d-tenant.ts`. |
| **"ZZ D Aislamiento"** (slug `zzd-aislamiento`) | Segundo tenant propio | El "otro negocio" de los specs de aislamiento (`metricas`, `pulso`). Se crea solo: `ensureIsolationTenant()`. |
| 80 "Boutique Demo Pro" | Demo | Specs de CLI-A (cotizaciones, POS, catálogo). No es un cliente real. |
| **87 "OnBike Margarita"** | **Cliente real** | **Ningún spec escribe en él.** Solo lecturas públicas con `readOnlyGuard()`. |

- `tokenFor()` de `d-tenant.ts` verifica en cada sesión que el negocio se llame `ZZ D…`; si no, aborta.
  `p0-helpers.ts` es un alias de `d-tenant.ts` y falla al cargar si el 267 no es un tenant `ZZ D…`.
- Lecturas públicas de un negocio real (`premium-header-inicio-busqueda`, `dominios-crawl`, `admin-plantillas`,
  `og-compartir`): se toma `readOnlyGuard()` en `beforeAll` y se llama su resultado en `afterAll`. Falla si la lectura
  escribió algo (ventas, pedidos, logs, eventos de analítica, productos, usuarios, cajas).
- Todo dato de un spec lleva prefijo `ZZ` y se borra al final. `cashSnapshot()` + `purgeCashSince()` limpian ventas
  sueltas (p. ej. los borradores `DRF-…` que el POS crea al abrirse), cajas y bitácora.

## Variable de entorno de Alta rápida: `LABEL_CAPTURE_BUSINESS_IDS`

Las rutas `/api/quick-add/*` (Alta rápida) responden **404** salvo para un `admin` de un negocio listado en
`LABEL_CAPTURE_BUSINESS_IDS` (lista separada por comas; vacía = nadie). Para que corran los specs que la usan
(`busqueda-codigos` → "Alta rápida", `producto-borrado` → "Alta rápida con stock") en el tenant propio:

```bash
LABEL_CAPTURE_BUSINESS_IDS=267 NODE_OPTIONS=--dns-result-order=ipv4first npx next dev -p 3103
E2E_BASE_URL=http://localhost:3103 npx playwright test tests/producto-borrado.spec.ts
```

Se pasa por el entorno del proceso al arrancar el servidor (tiene prioridad sobre `.env`), sin editar `.env`.
No uses el `.env` compartido para esto: en producción esa lista es la del cliente real.

## Otras variables del servidor que algunos specs exigen

- `CUSTOM_DOMAINS="onbikemargarita.com=onbike:premium"`: `premium-header-inicio-busqueda` ("dominio propio"), `dominios-crawl`
  y `dominios-propios` simulan el dominio con `x-forwarded-host`; sin esta variable en el servidor fallan por entorno.
- Migraciones: la base local suele ir con `prisma db push`, no con `migrate deploy`. Si el código de `main` usa tablas
  nuevas (p. ej. `business_addons` de planes v2) y la base no las tiene, fallan los specs de planes, `pulso` (pedido) y
  `admin-plantillas` (detalle) con `Unknown field … on model Business`: falta esquema, no es una regresión.

## Cómo correr

1. Servidor de desarrollo propio, en otro puerto, desde este worktree (el 3000 puede ser de otro CLI).
2. `E2E_BASE_URL=http://localhost:<puerto> npx playwright test tests/<spec>.spec.ts --project=chromium`.
3. Los specs firman su propia sesión con `JWT_SECRET` del `.env`; no dependen de `tests/.auth-state.json`.
4. Primer arranque de `next dev`: compila por ruta, así que un test puede fallar por timeout en frío; repetir.
5. `.env.test.local` (sin versionar) debe tener `E2E_BUSINESS_ID=267`.

## Dependencias de datos del tenant

- Plantilla premium del catálogo: `setCatalogTemplate('premium')` (restaurable); sin ella `/catalogo-premium/<slug>` da 404.
- Divisa en el checkout: `setDivisaMethods()` (`settings.catalog_divisa_methods`).
- El 267 no trae categorías ni un segundo admin: `ensureOwnCategory()` y `ensureSecondAdmin()` los crean y se borran.
- POS por UI y ventas pagadas exigen caja abierta: `openOwnCashRegister()` / `closeOwnCashRegister()` (`cash-helpers.ts`).
