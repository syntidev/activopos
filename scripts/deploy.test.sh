#!/usr/bin/env bash
# Prueba scripts/deploy.sh en un repo temporal con npm/npx/pm2/curl simulados. No toca este repo, ni la DB, ni PM2.
# Uso: bash scripts/deploy.test.sh
set -euo pipefail

SCRIPT="$(cd "$(dirname "$0")" && pwd)/deploy.sh"
ROOT="$(mktemp -d)"
FAILS=0

mkdir -p "$ROOT/bin"
cat > "$ROOT/bin/npm" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = run ]; then
  mkdir -p "$NEXT_DIST_DIR"; echo '{"tocado":true}' > tsconfig.json
  [ "${FAIL_BUILD:-0}" = 1 ] && exit 1
  echo new > "$NEXT_DIST_DIR/BUILD_ID"
fi
exit 0
EOF
printf '#!/usr/bin/env bash\nexit 0\n' > "$ROOT/bin/npx"
printf '#!/usr/bin/env bash\necho "$*" >> "$STUB_LOG"\n' > "$ROOT/bin/pm2"
cat > "$ROOT/bin/curl" <<'EOF'
#!/usr/bin/env bash
if [ "${BAD_NEW:-0}" = 1 ] && [ "$(cat .next/BUILD_ID)" = new ]; then printf 500; else printf 200; fi
EOF
chmod +x "$ROOT"/bin/*

g() { git -c user.email=t@t -c user.name=t -c core.autocrlf=false "$@"; }

setup() { # $1 = nombre del caso. Deja un "VPS" un commit por detrás de origin/main.
  local d="$ROOT/$1"
  mkdir -p "$d"; g init -q --bare -b main "$d/origin.git"; g clone -q "$d/origin.git" "$d/dev" 2>/dev/null
  ( cd "$d/dev"
    mkdir prisma; echo v1 > app.txt; echo s1 > prisma/schema.prisma
    echo '{}' > tsconfig.json; echo '{}' > tsconfig.deploy.json; echo '{}' > package-lock.json
    printf '/.next*/\n.deploy-prev\n' > .gitignore
    g add -A; g commit -qm v1; g push -q origin HEAD:main )
  g clone -q "$d/origin.git" "$d/app"
  ( cd "$d/app"; git config user.email t@t; git config user.name t; git config core.autocrlf false; mkdir .next; echo old > .next/BUILD_ID )
  ( cd "$d/dev"; echo v2 > app.txt; if [ "${SCHEMA:-0}" = 1 ]; then echo s2 > prisma/schema.prisma; fi; g commit -qam v2; g push -q origin HEAD:main )
  APP="$d/app"; LOCKF="$d/deploy.lock"; export STUB_LOG="$d/pm2.log"; : > "$STUB_LOG"
}

run() { PATH="$ROOT/bin:$PATH" APP_DIR="$APP" DEPLOY_LOCK="$LOCKF" HEALTH_TRIES=2 HEALTH_DELAY=0 bash "$SCRIPT" > "$APP/../out.log" 2>&1 && RC=0 || RC=$?; }
check() { if eval "$2"; then echo "  ok    $1"; else echo "  FALLA $1"; FAILS=$((FAILS + 1)); fi; }
id() { cat "$APP/$1/BUILD_ID" 2>/dev/null; }
reloads() { grep -c '^reload' "$STUB_LOG" || true; }
clean() { [ -z "$(git -C "$APP" status --porcelain --untracked-files=no)" ]; }

echo "1) build fallido"
setup fail; FAIL_BUILD=1 run
check "sale con error"                   '[ $RC -ne 0 ]'
check ".next intacto"                    '[ "$(id .next)" = old ] && [ ! -d "$APP/.next-prev" ]'
check "código vuelve al commit anterior" '[ "$(cat "$APP/app.txt")" = v1 ] && clean'
check "no toca pm2"                      '[ "$(reloads)" = 0 ]'
check "libera el lock"                   '[ ! -e "$LOCKF" ]'

echo "2) deploy correcto"
setup ok; run
check "sale 0"                           '[ $RC -eq 0 ]'
check "intercambio"                      '[ "$(id .next)" = new ] && [ "$(id .next-prev)" = old ] && [ ! -d "$APP/.next-build" ]'
check "código nuevo y árbol limpio"      '[ "$(cat "$APP/app.txt")" = v2 ] && clean'
check "un reload, lock libre"            '[ "$(reloads)" = 1 ] && [ ! -e "$LOCKF" ]'

echo "3) la versión nueva no da 200"
setup bad; BAD_NEW=1 run
check "sale con error"                   '[ $RC -ne 0 ]'
check "rollback de .next"                '[ "$(id .next)" = old ] && [ "$(id .next-failed)" = new ]'
check "rollback de código"               '[ "$(cat "$APP/app.txt")" = v1 ] && clean'
check "recarga dos veces y lo informa"   '[ "$(reloads)" = 2 ] && grep -q "rollback OK" "$APP/../out.log"'
check "libera el lock"                   '[ ! -e "$LOCKF" ]'

echo "4) lock ocupado"
setup lock; echo otro > "$LOCKF"; run
check "sale con error"                   '[ $RC -ne 0 ]'
check "no toca nada ni borra el lock ajeno" '[ "$(id .next)" = old ] && [ "$(cat "$APP/app.txt")" = v1 ] && [ "$(cat "$LOCKF")" = otro ]'

echo "5) schema cambiado sin SCHEMA_APPLIED"
SCHEMA=1 setup schema; run
check "se detiene antes del merge"       '[ $RC -ne 0 ] && [ "$(cat "$APP/app.txt")" = v1 ] && [ "$(id .next)" = old ]'
SCHEMA_APPLIED=1 run
check "con SCHEMA_APPLIED=1 despliega"   '[ $RC -eq 0 ] && [ "$(id .next)" = new ]'

rm -rf "$ROOT"
echo; [ "$FAILS" = 0 ] && echo "TODO OK" || { echo "$FAILS comprobaciones fallaron"; exit 1; }
