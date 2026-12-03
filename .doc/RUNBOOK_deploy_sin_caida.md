# RUNBOOK — Deploy sin caída (`scripts/deploy.sh`) y página de mantenimiento
# Generado: 3 Diciembre 2026 | CLI-A | Estado: probado en local; NUNCA ejecutado en el VPS. Pendiente auditoría CLI-C.

> No usar el `deploy.sh` de la raíz del repo (Sprint 3): compila sobre `.next` y ejecuta `prisma migrate deploy`.

## Qué hace

1. Toma el lock `/var/lock/activopos-deploy.lock` (pausa el cron `activopos-healthcheck.sh`).
2. Exige árbol limpio y anota el commit actual.
3. `git fetch` + `git merge origin/main --no-ff`, `npm install --legacy-peer-deps`, `npx prisma generate`.
4. Compila en `.next-build` (`NEXT_DIST_DIR`). **`.next` no se toca**: el sitio sigue sirviendo.
5. Build bueno: `.next` → `.next-prev`, `.next-build` → `.next`, `pm2 reload activopos`.
6. Verifica `200` en `/` y `/planes` (`http://localhost:3003`).
7. Cualquier fallo o Ctrl+C: restaura `.next`, vuelve el código al commit anterior (`git reset --keep`, reinstala, regenera Prisma) y,
   si ya había recargado, recarga otra vez y lo informa. El build que no dio 200 queda en `.next-failed`.

**No ejecuta `prisma db push` ni migraciones.** El rollback tampoco deshace cambios de base de datos.

### Límite real: "sin caída" no es "cero segundos"
`ecosystem.config.js` corre `instances: 1` en modo fork: ahí `pm2 reload` equivale a un restart y hay unos segundos sin respuesta
mientras Next arranca. Lo que desaparece es la caída de **todo el build**. La página de mantenimiento cubre esos segundos. Cero real
requeriría modo cluster con 2+ instancias (no se cambió). Una pestaña abierta con la versión anterior puede necesitar recargar.

## Uso

Primera vez (el script todavía no está en el VPS):

```bash
cd /var/www/activopos
git fetch origin
git show origin/main:scripts/deploy.sh > /root/deploy.sh
bash /root/deploy.sh
```

Siguientes:

```bash
cd /var/www/activopos
bash scripts/deploy.sh 2>&1 | tee /root/deploy-$(date +%Y%m%d-%H%M).log
```

Requisitos: `git config user.name` / `user.email` definidos en el VPS (el merge crea un commit), `git status` sin cambios en archivos
versionados, y RAM libre suficiente para compilar con la app corriendo.

Variables opcionales: `APP_DIR`, `DEPLOY_LOCK`, `APP_NAME`, `HEALTH_BASE`, `NEXT_BUILD_DIR` (debe empezar por `.next-`; con un nombre
distinto de `.next-build` hay que agregarlo al `include` de `tsconfig.deploy.json`), `HEALTH_TRIES` (30), `HEALTH_DELAY` (2),
`SCHEMA_APPLIED`.

## Cuando cambia `prisma/schema.prisma`

El script **se detiene antes del merge**. Primero, a mano:

```bash
cd /var/www/activopos
mysqldump --single-transaction --routines activopos > /root/activopos-pre-dbpush-$(date +%Y%m%d-%H%M).sql
ls -lh /root/activopos-pre-dbpush-*.sql          # si no existe o pesa 0 bytes: PARAR
git fetch origin
git show origin/main:prisma/schema.prisma > /root/schema.nuevo.prisma
npx prisma db push --schema /root/schema.nuevo.prisma
```

Si `db push` anuncia pérdida de datos: **PARAR**, nunca `--accept-data-loss`. Marcar las migraciones nuevas con
`npx prisma migrate resolve --applied <nombre>` (nunca `migrate deploy` en el VPS). Después:

```bash
SCHEMA_APPLIED=1 bash scripts/deploy.sh
```

Entre el `db push` y el fin del deploy corre el código viejo sobre el esquema nuevo: solo es seguro con cambios aditivos.

## Rollback manual (un deploy que dio 200 pero está mal)

Solo hay **una** versión anterior: `.next-prev`, cuyo commit está en `.deploy-prev`.

```bash
cd /var/www/activopos
(set -o noclobber; echo manual > /var/lock/activopos-deploy.lock)    # si falla, hay otro deploy: PARAR
ls -d .next .next-prev && cat .deploy-prev                          # si falta .next-prev: PARAR
rm -rf .next-failed
mv .next .next-failed && mv .next-prev .next
git reset --keep "$(cat .deploy-prev)"
npm install --legacy-peer-deps && npx prisma generate
pm2 reload activopos
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3003/
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3003/planes
rm -f /var/lock/activopos-deploy.lock
```

El siguiente deploy vuelve a traer `origin/main`: corregir o revertir el commit malo en `main` antes.

## Lock huérfano

Si el proceso murió sin limpiar (`kill -9`, reinicio del VPS):

```bash
cat /var/lock/activopos-deploy.lock       # pid y fecha
ps -p <pid>                               # si sigue vivo: NO tocar
ls -d .next .next-prev .next-build 2>/dev/null
# Si NO existe .next pero sí .next-prev (murió a mitad del intercambio):  mv .next-prev .next && pm2 reload activopos
git log --oneline -3                      # si quedó el merge sin desplegar, volver al commit que corresponde a .next
rm -f /var/lock/activopos-deploy.lock
```

El cron ignora un lock de más de 30 minutos y volvería a reiniciar la app.

## nginx: página de mantenimiento

`public/mantenimiento.html` es estática y **sin marca** (la ven también los dominios de clientes). La sirve nginx desde disco, no Next.
Agregar en **cada** bloque `server` que haga proxy al puerto 3003 (activopos.com y dominios propios):

```nginx
error_page 502 503 504 /mantenimiento.html;

location = /mantenimiento.html {
    root /var/www/activopos/public;
    internal;
    add_header Cache-Control "no-store" always;
}
```

- Respaldar el archivo del sitio antes; luego `nginx -t && systemctl reload nginx`.
- El código de estado sigue siendo 502/503/504 (los buscadores no la indexan); la página se recarga sola cada 30 s.
- No activar `proxy_intercept_errors`: así un 503 que responda la propia app (JSON de una API) llega intacto al cliente.
- `internal` hace que la URL directa no sea accesible desde fuera. Para probar: con la app detenida en una ventana acordada, abrir el sitio.

## Probar el script sin tocar nada

`bash scripts/deploy.test.sh`: repo temporal con npm/pm2/curl simulados (build fallido, intercambio, rollback por no-200, lock ocupado,
schema cambiado).
