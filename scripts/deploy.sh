#!/usr/bin/env bash
# Deploy sin caída de ActivoPOS (VPS). Uso (dentro de tmux): bash scripts/deploy.sh   — ver .doc/RUNBOOK_deploy_sin_caida.md
#
# Compila en .next-build SIN tocar .next; solo si el build pasa intercambia las carpetas y hace pm2 reload.
# Cualquier fallo (o Ctrl+C) deja .next y el código en el commit anterior. NO ejecuta prisma db push / migrate.
# Todo se escribe en .deploy.log; en la terminal solo salen las líneas [deploy].
#
# Variables (todas opcionales): APP_DIR, DEPLOY_LOCK, DEPLOY_LOG, APP_NAME, HEALTH_BASE, NEXT_BUILD_DIR (.next-*), HEALTH_TRIES,
# HEALTH_DELAY, SCHEMA_APPLIED=1 (confirma que el db push manual ya se hizo), DEPS_OK=1 (confirma deploy con cambio de dependencias),
# FORCE=1 (recompila aunque no haya commits nuevos, p. ej. tras cambiar una variable NEXT_PUBLIC_*).
set -Eeuo pipefail

APP_DIR="${APP_DIR:-/var/www/activopos}"
LOCK="${DEPLOY_LOCK:-/var/lock/activopos-deploy.lock}"
LOG="${DEPLOY_LOG:-$APP_DIR/.deploy.log}"
APP_NAME="${APP_NAME:-activopos}"
BASE_URL="${HEALTH_BASE:-http://localhost:3003}"
BUILD_DIR="${NEXT_BUILD_DIR:-.next-build}"
TRIES="${HEALTH_TRIES:-30}"
DELAY="${HEALTH_DELAY:-2}"
# Archivos versionados que npm install / next build reescriben en el servidor.
GENERATED=(package-lock.json tsconfig.json tsconfig.deploy.json)

STAGE=start   # start → merged → swapping → swapped → done
PREV=""
PREV_ORIGEN=""

# Va al log (stdout) y a la terminal (fd 3). Si la terminal se cerró, el deploy no se entera.
log() {
  local m="[deploy $(date +%H:%M:%S)] $*"
  echo "$m"
  { echo "$m" >&3; } 2>/dev/null || true
}
die() { log "ERROR: $*"; exit 1; }

restore_generated() {
  local f
  for f in "${GENERATED[@]}"; do
    git diff --quiet HEAD -- "$f" || git show "HEAD:$f" > "$f"
  done
}

# Vuelve el código, node_modules y el cliente Prisma al commit anterior. --keep: nunca pisa cambios locales.
restore_code() {
  git merge --abort >/dev/null 2>&1
  restore_generated
  git reset --keep "$PREV" || return 1
  local rc=0
  { npm install --legacy-peer-deps && npx prisma generate; } || rc=1
  restore_generated || rc=1   # npm install vuelve a ensuciar package-lock.json: el árbol debe quedar limpio
  return "$rc"
}

restore_build() {
  [ -d .next-prev ] || return 0
  if [ -d .next ]; then rm -rf .next-failed; mv .next .next-failed || return 1; fi
  mv .next-prev .next
}

# 200 en /, /planes y el manifiesto del BUILD_ID que está en .next (prueba que el proceso sirve ESE build y sus estáticos).
healthy() {
  local i p code ok id
  id="$(cat .next/BUILD_ID 2>/dev/null || true)"
  for ((i = 1; i <= TRIES; i++)); do
    ok=1
    for p in / /planes "/_next/static/$id/_buildManifest.js"; do
      code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$BASE_URL$p" || true)"
      [ "$code" = 200 ] || { ok=0; log "intento $i: $p respondió ${code:-sin respuesta}"; break; }
    done
    [ "$ok" = 1 ] && return 0
    sleep "$DELAY"
  done
  return 1
}

cleanup() {
  local code=$?
  trap '' INT TERM HUP   # el rollback no se interrumpe
  set +e
  case "$STAGE" in
    merged)
      log "fallo antes del intercambio: .next no se tocó, el sitio sigue con la versión anterior"
      restore_code || log "CRITICO: no se pudo restaurar el código a $PREV: revisar a mano" ;;
    swapping | swapped)
      log "ROLLBACK a la versión anterior ($PREV)"
      restore_build || log "CRITICO: no se pudo restaurar .next desde .next-prev"
      restore_code || log "CRITICO: no se pudo restaurar el código a $PREV: revisar a mano"
      if [ "$STAGE" = swapped ]; then
        pm2 reload "$APP_NAME"
        if healthy; then log "rollback OK: el sitio responde con la versión anterior (build fallido en .next-failed)"
        else log "CRITICO: tras el rollback el sitio NO da 200. Revisar: pm2 logs $APP_NAME"; fi
      fi ;;
  esac
  rm -f "$LOCK"
  [ "$STAGE" = done ] || { [ "$code" -ne 0 ] || code=1; }
  log "fin (exit $code). Log completo: $LOG"
  exit "$code"
}

# Punto de retorno = el commit que está sirviendo el sitio, NO el HEAD de ahora.
# Si Carlos ya mergeó a mano (git pull / git merge origin/main), HEAD ya es el commit nuevo y un rollback a HEAD no volvería a nada.
# Entonces se usa, en orden: .next/.commit (lo que se compiló), ORIG_HEAD o HEAD@{1} (reflog); el candidato debe ser ancestro de HEAD.
# Lee $pending y $built; fija PREV y PREV_ORIGEN (para el log).
resolver_prev() {
  PREV="$(git rev-parse HEAD)"
  if [ "$pending" != 0 ] || [ "$built" = "$PREV" ]; then PREV_ORIGEN="HEAD (el merge lo hace este script)"; return 0; fi
  local c src
  for src in .next/.commit ORIG_HEAD 'HEAD@{1}'; do
    if [ "$src" = .next/.commit ]; then c="$built"; else c="$(git rev-parse -q --verify "$src" 2>/dev/null || true)"; fi
    if [ -n "$c" ] && [ "$c" != "$PREV" ] && git merge-base --is-ancestor "$c" HEAD 2>/dev/null; then
      PREV="$c"; PREV_ORIGEN="$src (merge a mano detectado)"; return 0
    fi
  done
  PREV_ORIGEN="HEAD (sin otro punto de retorno disponible)"
}

main() {
  trap '' PIPE   # una terminal o tubería cerrada no aborta el deploy
  cd "$APP_DIR" || { echo "no existe $APP_DIR" >&2; exit 1; }
  exec 3>&1
  echo "log completo: $LOG  (seguir: tail -f $LOG)"
  exec >> "$LOG" 2>&1
  echo "===== deploy $(date '+%F %T %z') pid=$$ ====="

  case "$BUILD_DIR" in
    */* | .next-prev | .next-failed) die "NEXT_BUILD_DIR no válido: $BUILD_DIR" ;;
    .next-?*) ;;
    *) die "NEXT_BUILD_DIR debe empezar por .next- (recibido: $BUILD_DIR)" ;;
  esac

  # Creación atómica (O_EXCL). Mientras exista, el healthcheck del cron no reinicia la app.
  (set -o noclobber; echo "pid=$$ $(date)" > "$LOCK") 2>/dev/null ||
    die "hay un deploy en curso o un lock huérfano: $LOCK ($(cat "$LOCK" 2>/dev/null)). Ver runbook."
  trap cleanup EXIT
  trap 'exit 130' INT TERM HUP

  local branch dirty pending built
  branch="$(git rev-parse --abbrev-ref HEAD)"
  [ "$branch" = main ] || die "la rama actual es '$branch': el deploy solo corre en main"
  dirty="$(git status --porcelain --untracked-files=no)"
  [ -z "$dirty" ] || die "hay cambios locales en archivos versionados:"$'\n'"$dirty"

  git fetch origin
  pending="$(git rev-list --count HEAD..origin/main)"
  built="$(cat .next/.commit 2>/dev/null || true)"   # commit desde el que se compiló lo que está sirviendo
  resolver_prev
  log "commit anterior (rollback): $PREV  [origen: $PREV_ORIGEN]"
  if [ "$pending" = 0 ] && [ "$built" = "$(git rev-parse HEAD)" ] && [ "${FORCE:-0}" != 1 ]; then
    log "nada que desplegar: origin/main no trae commits nuevos y .next ya es de este commit (FORCE=1 para recompilar)"
    STAGE=done
    exit 0
  fi
  if [ "${SCHEMA_APPLIED:-0}" != 1 ] && ! git diff --quiet "$PREV" origin/main -- prisma/schema.prisma; then
    die "prisma/schema.prisma cambió: respaldo + db push manual primero (runbook) y repetir con SCHEMA_APPLIED=1"
  fi
  if [ "${DEPS_OK:-0}" != 1 ] && ! git diff --quiet "$PREV" origin/main -- package.json package-lock.json; then
    die "cambian package.json / package-lock.json: desplegar en horario de poco tráfico (runbook) con DEPS_OK=1"
  fi

  STAGE=merged
  git merge origin/main --no-ff -m "deploy: merge origin/main"
  npm install --legacy-peer-deps
  npx prisma generate

  rm -rf "$BUILD_DIR"
  log "compilando en $BUILD_DIR (el sitio sigue sirviendo .next)"
  NEXT_DIST_DIR="$BUILD_DIR" npm run build
  [ -f "$BUILD_DIR/BUILD_ID" ] || die "el build no produjo $BUILD_DIR/BUILD_ID"
  restore_generated
  git rev-parse HEAD > "$BUILD_DIR/.commit"   # viaja con la carpeta en el intercambio (y en el rollback)

  rm -rf .next-prev .next-failed
  echo "$PREV" > .deploy-prev   # solo aquí: siempre corresponde al .next-prev que se crea a continuación
  STAGE=swapping
  if [ -d .next ]; then mv .next .next-prev; fi
  mv "$BUILD_DIR" .next
  STAGE=swapped
  pm2 reload "$APP_NAME"
  sleep "$DELAY"
  healthy || die "la versión nueva no da 200 en /, /planes y su _buildManifest.js"

  STAGE=done
  pm2 save || log "aviso: pm2 save falló"
  log "OK: $(git rev-parse --short HEAD) en producción. Anterior: $PREV (.next-prev conservado)"
}

# En una sola línea: bash ya leyó todo el archivo antes de que el merge pueda reemplazar este script.
[ "${DEPLOY_SOURCE_ONLY:-0}" = 1 ] || { main "$@"; exit $?; }   # DEPLOY_SOURCE_ONLY=1: solo definir funciones (scripts/simular-deploy-retorno.sh)
