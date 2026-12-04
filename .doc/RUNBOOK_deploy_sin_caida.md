# RUNBOOK — Deploy sin caída (`scripts/deploy.sh`) y página de mantenimiento
# Generado: 3 Diciembre 2026 | CLI-A | Estado: probado en local; NUNCA ejecutado en el VPS. Pendiente auditoría CLI-C.

> No usar el `deploy.sh` de la raíz del repo (Sprint 3): compila sobre `.next` y ejecuta `prisma migrate deploy`.

## Qué hace

1. Abre su log (`/var/www/activopos/.deploy.log`) y toma el lock `/var/lock/activopos-deploy.lock` (pausa el cron `activopos-healthcheck.sh`).
2. Aborta si la rama no es `main` o si hay cambios locales en archivos versionados (los sin versionar no cuentan). Anota el commit actual.
3. `git fetch`. Si `origin/main` no trae commits nuevos **y** `.next/.commit` (el commit desde el que se compiló) es el actual, sale con
   "nada que desplegar" sin tocar `.next` ni `.next-prev`. Se detiene antes
   del merge si cambió `schema.prisma` o `package.json` / `package-lock.json` (ver abajo). Luego `git merge origin/main --no-ff`,
   `npm install --legacy-peer-deps`, `npx prisma generate`.
4. Compila en `.next-build` (`NEXT_DIST_DIR`). **`.next` no se toca**: el sitio sigue sirviendo.
5. Build bueno: `.next` → `.next-prev`, `.next-build` → `.next`, `pm2 reload activopos`.
6. Verifica `200` en `/`, `/planes` y `/_next/static/<BUILD_ID nuevo>/_buildManifest.js` (`http://localhost:3003`).
7. Cualquier fallo o Ctrl+C: restaura `.next`, vuelve el código al commit anterior (`git reset --keep`, reinstala, regenera Prisma) y,
   si ya había recargado, recarga otra vez y lo informa. El build que no dio 200 queda en `.next-failed`.

**No ejecuta `prisma db push` ni migraciones.** El rollback tampoco deshace cambios de base de datos.

### Límite real: "sin caída" no es "cero segundos"
PM2 corre la app en **modo cluster con 1 instancia** (`instances: 1`). Con una sola instancia puede haber unos segundos sin respuesta
durante `pm2 reload`, mientras Next arranca. Lo que desaparece es la caída de **todo el build**; la página de mantenimiento cubre esos
segundos. **El cero real requiere 2 instancias**: es un paso aparte, no se hace ahora. Una pestaña abierta con la versión anterior puede
necesitar recargar.

## Uso: siempre dentro de tmux

Así un corte de SSH no mata el deploy a la mitad.

```bash
tmux new -s deploy              # abrir la sesión y correr el deploy dentro
tmux attach -t deploy           # reengancharse si se cayó el SSH (tmux ls para ver las sesiones)
# salir sin matarlo: Ctrl+b y luego d
```

Primera vez (el script todavía no está en el VPS), dentro de la sesión:

```bash
cd /var/www/activopos
git fetch origin
git show origin/main:scripts/deploy.sh > /root/deploy.sh
bash /root/deploy.sh
```

Siguientes:

```bash
cd /var/www/activopos
bash scripts/deploy.sh
```

El script escribe **todo** (npm, build, git) en `/var/www/activopos/.deploy.log`, con una marca `===== deploy <fecha> =====` por corrida;
el log se acumula. En la terminal solo salen las líneas `[deploy ...]`. Para ver el detalle en vivo, en otro panel (`Ctrl+b` `"`):
`tail -f /var/www/activopos/.deploy.log`.

Requisitos: estar en `main`; `git config user.name` / `user.email` definidos en el VPS (el merge crea un commit); sin cambios en archivos
versionados; RAM libre suficiente para compilar con la app corriendo. Si aborta por cambios locales (p. ej. un `package-lock.json`
modificado por un deploy antiguo), revisar con `git diff` y, solo si no hay nada que conservar, restaurar ese archivo:
`git show HEAD:package-lock.json > package-lock.json`.

Variables opcionales: `APP_DIR`, `DEPLOY_LOCK`, `DEPLOY_LOG`, `APP_NAME`, `HEALTH_BASE`, `NEXT_BUILD_DIR` (debe empezar por `.next-`; con un
nombre distinto de `.next-build` hay que agregarlo al `include` de `tsconfig.deploy.json`), `HEALTH_TRIES` (30), `HEALTH_DELAY` (2),
`SCHEMA_APPLIED`, `DEPS_OK`, `FORCE`.

## Recompilar sin commits nuevos (`FORCE=1`)

Las variables `NEXT_PUBLIC_*` quedan fijadas **en el build**: tras cambiar una en `.env.production` no hay commit nuevo y el script diría
"nada que desplegar". Forzar:

```bash
FORCE=1 bash scripts/deploy.sh
```

Si `.next/.commit` no existe o no coincide con el commit actual (primer uso, `git pull` a mano, `npm run build` a mano), el script compila
sin necesidad de `FORCE`. En ese caso las guardas de schema y dependencias no ven cambios ya traídos por el `pull`: revisarlos a mano.

## Cuando cambian las dependencias (`package.json` / `package-lock.json`)

El script **se detiene antes del merge**. `npm install` cambia `node_modules` **mientras la app vieja sigue sirviendo**, así que ese caso
se despliega **en horario de poco tráfico**:

```bash
DEPS_OK=1 bash scripts/deploy.sh
```

Si además cambió el schema: primero el paso siguiente y correr con `SCHEMA_APPLIED=1 DEPS_OK=1`.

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
# npm install reescribe package-lock.json: restaurarlo DESPUÉS, o el próximo deploy aborta por cambios locales
for f in package-lock.json tsconfig.json tsconfig.deploy.json; do git diff --quiet HEAD -- "$f" || git show "HEAD:$f" > "$f"; done
git status --porcelain --untracked-files=no                         # debe salir vacío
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
