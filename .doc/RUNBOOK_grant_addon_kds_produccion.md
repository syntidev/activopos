# RUNBOOK — Conceder el add-on KDS a los tenants de producción (Planes v2)
# Generado: 25 Noviembre 2026 | CLI-A | Estado: LISTO, NO EJECUTADO. Nada de esto se corrió contra el VPS.
# Script: `scripts/grant-addon.cjs` (Node simple, ya en main). No contiene ids fijos: los recibe por argumento.

## Por qué hace falta

En Planes v2 el KDS deja de ser libre: pasa a ser un derecho (plan Operación **o** add-on `kds` sobre un plan pago).
Los tenants que hoy lo usan se quedan sin acceso (`403 PLAN_LIMIT` y `/kds` → 404) en cuanto se despliega el código nuevo,
salvo que antes tengan el add-on. Ids de producción acordados: **4, 8, 33, 55**.

El script concede el add-on a esa lista **explícita**, es **dry-run por defecto**, **idempotente**, y deja un `ActivityLog`
`addon_updated` por negocio. Sin ids no hace nada (sale con error). Ninguna migración ni el build lo invocan.

## Orden dentro del deploy

> **NO usar `npx prisma migrate deploy` en el VPS.** Hay 17 migraciones antiguas sin registrar en `_prisma_migrations`: `migrate deploy` las
> aplicaría de nuevo y fallaría por columnas duplicadas (P3018), bloqueando toda migración futura. En el VPS el esquema se aplica con
> **`db push`** y las migraciones nuevas se **marcan** como aplicadas con `migrate resolve --applied`.

El script necesita que la columna `businesses.addons` exista y que el cliente Prisma esté generado. El grant va **después del `db push` +
`migrate resolve` y antes de `pm2 restart`**:

```
cd /var/www/activopos
git pull origin main                     # (cuando feat/planes-v2 esté en main, tras aprobación de Carlos)
mysqldump --single-transaction --routines activopos > /root/activopos-pre-dbpush-$(date +%Y%m%d-%H%M).sql   # RESPALDO ANTES de db push (a archivo, nunca a tabla)
ls -lh /root/activopos-pre-dbpush-*.sql  # confirmar que existe y no pesa 0 bytes; si falla, PARAR
npx prisma generate
npx prisma db push                       # crea las columnas nuevas desde schema.prisma (businesses.addons, clients.credit_*, restaurante, ...)
npx prisma migrate status                # lista lo pendiente (ver nota abajo)
npx prisma migrate resolve --applied 20261125000001_business_addons
npx prisma migrate resolve --applied 20261124000001_restaurante_base
npx prisma migrate resolve --applied 20261125000001_restaurante_cuenta
npx prisma migrate resolve --applied 20261126000001_restaurante_cobro
#   (cada una SOLO tras su verificación SQL de la tabla "Migraciones a marcar")
#   + las demás migraciones NUEVAS de este release cuya columna acaba de crear el db push o ya existía (ver "Migraciones a marcar")
# ── AQUÍ: dry-run, revisar, y recién entonces la ejecución real (abajo) ──
touch /var/lock/activopos-deploy.lock    # pausa el healthcheck durante el build
pm2 stop activopos
rm -rf .next
npm run build
pm2 restart activopos --update-env
pm2 save
rm -f /var/lock/activopos-deploy.lock    # SIEMPRE, también si el build falló
```

**Por qué el respaldo:** `db push` de restaurante **ensancha los enums** `users.role` y `orders.origin` (`MODIFY COLUMN`). No pierde valores, pero reescribe la definición de columnas en tablas con datos reales; sin dump no hay vuelta atrás limpia.

**Leer la salida de `db push` antes de seguir.** Si anuncia pérdida de datos o quiere borrar tablas/columnas, **PARAR**: nunca usar
`--accept-data-loss`. (Lección registrada en `CHECKLIST_ALTA_MARCA_CATALOGO.md`: un respaldo guardado como tabla dentro de la base hace que
`db push` intente borrarla; los respaldos van a archivo `/root/*.sql`.)

**Qué esperar de `migrate status`:** seguirá listando como no aplicadas las 17 migraciones antiguas. Es lo esperado y **no se tocan aquí**.
Solo se marcan las migraciones nuevas de este release.

### Migraciones a marcar (una vez confirmado que su columna existe tras el `db push`)

| Migración | Qué crea |
|---|---|
| `20261124000002_client_credit` | `clients.credit_authorized`, `clients.credit_limit_usd` |
| `20261125000001_business_addons` | `businesses.addons` |
| `20261126000001_sale_cargo_pct` | `sales.cargo_pct` (en el VPS ya existe; solo se marca) |
| `20261124000001_restaurante_base` | `businesses.restaurante_enabled`; tablas `service_areas`, `dining_tables`, `floor_elements`; ensancha enums `users.role` (+`waiter`,`kitchen`) y `orders.origin` (+`table`) |
| `20261125000001_restaurante_cuenta` | `orders.table_id`/`waiter_id`/`account_status`/…; `order_items.kds_status`/`station_id`/`course`/…; `categories.station_id`, `products.station_id`; tablas `prep_stations`, `user_stations`, `product_modifiers`, `table_events` |
| `20261126000001_restaurante_cobro` | `sale_items.order_item_id`, `sales.table_order_id`; tablas `sale_tips`, `order_tables` |

Para cada una: **verificar antes de marcar** (si falta el objeto, la migración NO se marca: PARAR y revisar la salida del `db push`).

```sql
SHOW COLUMNS FROM businesses LIKE 'addons';                 -- business_addons
SHOW COLUMNS FROM clients    LIKE 'credit_authorized';      -- client_credit
SHOW COLUMNS FROM sales      LIKE 'cargo_pct';              -- sale_cargo_pct
-- restaurante_base
SHOW COLUMNS FROM businesses LIKE 'restaurante_enabled';
SHOW TABLES  LIKE 'dining_tables';                          -- y service_areas, floor_elements
SHOW COLUMNS FROM orders     LIKE 'origin';                 -- Type debe incluir 'table'
SHOW COLUMNS FROM users      LIKE 'role';                   -- Type debe incluir 'waiter','kitchen'
-- restaurante_cuenta
SHOW COLUMNS FROM orders      LIKE 'table_id';
SHOW COLUMNS FROM order_items LIKE 'kds_status';
SHOW TABLES  LIKE 'prep_stations';                          -- y user_stations, product_modifiers, table_events
-- restaurante_cobro
SHOW COLUMNS FROM sales       LIKE 'table_order_id';
SHOW COLUMNS FROM sale_items  LIKE 'order_item_id';
SHOW TABLES  LIKE 'sale_tips';                              -- y order_tables
```
```
npx prisma migrate resolve --applied <nombre_de_la_migracion>
```

Mientras corre el código viejo, la columna `addons` es inocua (nadie la lee): conceder antes del restart no cambia nada para los clientes.

## Requisitos previos (verificar, no asumir)

1. **Los 4 negocios están en un plan de pago** (`negocio_activo` u `operacion`). Sobre `gratis` el add-on **no concede derecho**: el script los
   omite (`skipped_free`). Si alguno es `gratis`, primero se decide su plan desde el panel admin.
2. **Node simple, sin `ts-node`**: el script es `scripts/grant-addon.cjs` (CommonJS). Solo usa `@prisma/client` y `@prisma/adapter-mariadb`
   (dependencias de producción, ya instaladas) y lee los `.env` a mano (`.env.production` primero, luego `.env`, igual que Next en producción);
   no necesita `dotenv`, `ts-node` ni `tsconfig-paths`. Requiere el cliente Prisma generado (`npx prisma generate`, ya en la receta de arriba).
   Comprobación previa: `node -v` (cualquier Node ≥ 16 sirve) y `node -e "require('@prisma/client'); require('@prisma/adapter-mariadb'); console.log('ok')"`
   desde `/var/www/activopos`.
3. **Id de un super_admin de producción** para `--by` (queda en el `ActivityLog`). Se obtiene con:
   ```sql
   SELECT id, email FROM users WHERE role = 'super_admin';
   ```

## 1) Antes: ver quién tiene KDS en uso hoy (solo lectura)

```sql
SELECT b.id, b.name, b.catalog_plan, b.addons, COUNT(o.id) AS pedidos_kds
FROM businesses b
LEFT JOIN orders o ON o.business_id = b.id AND o.send_to_kds = 1
GROUP BY b.id
HAVING pedidos_kds > 0
ORDER BY pedidos_kds DESC;
```

Debe coincidir con 4, 8, 33, 55. Si aparece otro negocio con pedidos de cocina que no está en la lista, **parar y avisar a Carlos** antes de seguir.

Además, el KDS exige **derecho Y preferencia**: `kds` debe estar en `modules_enabled` del tenant (el valor por defecto de la columna NO lo incluye).
Si un tenant usa el KDS sin tenerlo en su lista, el add-on no le basta: tras el deploy recibiría `403 MODULE_DISABLED` hasta encenderlo en
Configuración > Módulos. Verificar antes:

```sql
SELECT id, name, catalog_plan, addons, FIND_IN_SET('kds', modules_enabled) > 0 AS kds_encendido
FROM businesses WHERE id IN (4,8,33,55);
```

Si alguno sale `kds_encendido = 0` y sí usa la cocina, avisar a Carlos: la preferencia la escribe el tenant, no este script.

## 2) DRY-RUN (no escribe nada)

```
cd /var/www/activopos
node scripts/grant-addon.cjs --addon kds --ids 4,8,33,55
```

(`npm run grant:addon -- --addon kds --ids 4,8,33,55` hace exactamente lo mismo.)

La primera línea de la salida dice **a qué base de datos se conecta** (`Base de datos: <host> / <nombre>`): verificar que es la de producción antes de seguir.
Por cada id imprime:

```
  #4  <nombre del negocio>
      plan: negocio_activo | subscription_active: sí | subscription_expires_at: 2026-12-31
      kds en modules_enabled: sí | add-ons actuales: []
      ⚠ <advertencias, si las hay>
      → would_grant  [] → [kds]
```

Advertencias posibles (cada una puede dejar al cliente sin KDS aunque tenga el add-on; **resolverlas antes del deploy**):

| Advertencia | Qué hacer |
|---|---|
| `plan gratis: el add-on NO concede derecho sobre gratis` | El script lo omite. Decidir su plan desde el panel admin |
| `suscripción suspendida` | Sin derecho hasta reactivarla |
| `suscripción vencida el AAAA-MM-DD` | Sin derecho hasta renovar |
| `kds apagado en modules_enabled` | El tenant debe encenderlo en Configuración > Módulos; el add-on no basta |

Resultado final por negocio (`→`):

| Resultado | Significa |
|---|---|
| `would_grant` | Lo concedería (plan de pago, aún sin el add-on) |
| `already` | Ya lo tiene: no cambia nada |
| `skipped_free` | Plan gratis: el add-on no concede derecho; resolver su plan primero |
| `not_found` | El id no existe en esta base: **parar y revisar los ids** |

Se sigue solo si los 4 salen `would_grant` (o `already`) y las advertencias están resueltas o aceptadas por Carlos.

## 3) EJECUCIÓN REAL

Reemplazar `<ID_SUPER_ADMIN>` por el id del paso de requisitos.

```
cd /var/www/activopos
node scripts/grant-addon.cjs --addon kds --ids 4,8,33,55 --apply --by <ID_SUPER_ADMIN>
```

Es seguro repetirlo: lo ya concedido sale `already` y no escribe ni registra de nuevo.

## 3b) CONGELAR PRECIO (legacy_price) — también ANTES de `pm2 restart`

Pone `businesses.settings.legacy_price = true` en los clientes existentes que Carlos indique (**los ids los decide Carlos; el script no
elige ninguno**). Preserva el resto de claves de `settings`, omite plan gratis, es idempotente y deja un `legacy_price_locked` por negocio.

```
cd /var/www/activopos
# 1) DRY-RUN: por id imprime nombre, plan, suscripción y si ya tiene la marca. No escribe nada.
node scripts/lock-legacy-price.cjs --ids <IDS_A_CONGELAR>
# 2) revisar la salida (esperado: would_lock o already; skipped_free = plan gratis, se omite) y recién entonces:
node scripts/lock-legacy-price.cjs --ids <IDS_A_CONGELAR> --apply --by <ID_SUPER_ADMIN>
```

Sin `--ids` sale con error y no hace nada. Repetirlo es seguro (`already`: no escribe ni registra).

Verificación (solo lectura):

```sql
SELECT id, name, JSON_EXTRACT(settings, '$.legacy_price') AS legacy_price FROM businesses WHERE id IN (<IDS_A_CONGELAR>);
SELECT business_id, user_id, created_at FROM activity_logs WHERE action = 'legacy_price_locked' ORDER BY id DESC;
```

Esperado: `legacy_price = true` en cada id no gratis y un `legacy_price_locked` por negocio. Revertir (si Carlos lo pide):
`UPDATE businesses SET settings = JSON_REMOVE(settings, '$.legacy_price') WHERE id = <id>;`

## 4) Verificación posterior (solo lectura)

```sql
SELECT id, name, addons FROM businesses WHERE id IN (4,8,33,55);
```

Esperado: `addons = 'kds'` en los 4 (la columna es un CSV; hoy `kds` es el único add-on).

Registro de la concesión (un `addon_updated` por negocio):

```sql
SELECT business_id, user_id, action, created_at, new_values
FROM activity_logs
WHERE action = 'addon_updated' AND business_id IN (4,8,33,55)
ORDER BY id DESC;
```

Comprobar además que **ningún otro negocio** recibió el add-on:

```sql
SELECT id, name, addons FROM businesses WHERE addons <> '' AND id NOT IN (4,8,33,55);
```

(debe devolver solo lo que ya tuviera un add-on antes de este deploy; sin filas si es la primera concesión).

## 5) Después del restart

- `/kds` abre y `GET /api/kds/orders` responde 200 para los 4 negocios (con `kds` en su preferencia de módulos).
- Un tenant sin plan Operación ni add-on recibe 403 `PLAN_LIMIT` en `/api/kds/orders` (comportamiento esperado de Planes v2).

## Revertir una concesión

El script solo concede. Para quitar un add-on se usa el panel admin (`PATCH /api/admin/tenants/[id]/plan` con `addons: []`, conjunto
absoluto), que también deja `ActivityLog`. Quitarlo no borra datos ni edita `modules_enabled`.
