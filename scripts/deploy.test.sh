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
echo "npm-stub $*"
if [ "$1" = install ] && [ "${DIRTY_LOCK:-0}" = 1 ]; then echo '{"reescrito":true}' > package-lock.json; fi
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
url="${!#}"; echo "$url" >> "$CURL_LOG"
new=0; [ "$(cat .next/BUILD_ID)" = new ] && new=1
if [ "${BAD_NEW:-0}" = 1 ] && [ $new = 1 ]; then printf 500
elif [ "${NO_MANIFEST:-0}" = 1 ] && [ $new = 1 ] && [[ "$url" == */_buildManifest.js ]]; then printf 404
else printf 200; fi
EOF
chmod +x "$ROOT"/bin/*

g() { git -c user.email=t@t -c user.name=t -c core.autocrlf=false "$@"; }

setup() { # $1 = nombre del caso. Deja un "VPS" un commit por detrás de origin/main. SCHEMA=1 / DEPS=<archivo> cambian ese archivo.
  local d="$ROOT/$1"
  mkdir -p "$d"; g init -q --bare -b main "$d/origin.git"; g clone -q "$d/origin.git" "$d/dev" 2>/dev/null
  ( cd "$d/dev"
    mkdir prisma; echo v1 > app.txt; echo s1 > prisma/schema.prisma
    echo '{}' > tsconfig.json; echo '{}' > tsconfig.deploy.json; echo '{}' > package.json; echo '{}' > package-lock.json
    printf '/.next*/\n.deploy-prev\n.deploy.log\n' > .gitignore
    g add -A; g commit -qm v1; g push -q origin HEAD:main )
  g clone -q "$d/origin.git" "$d/app"
  ( cd "$d/app"; git config user.email t@t; git config user.name t; git config core.autocrlf false; mkdir .next; echo old > .next/BUILD_ID )
  ( cd "$d/dev"; echo v2 > app.txt
    if [ "${SCHEMA:-0}" = 1 ]; then echo s2 > prisma/schema.prisma; fi
    if [ -n "${DEPS:-}" ]; then echo '{"v":2}' > "$DEPS"; fi
    g commit -qam v2; g push -q origin HEAD:main )
  APP="$d/app"; LOCKF="$d/deploy.lock"; export STUB_LOG="$d/pm2.log" CURL_LOG="$d/curl.log"; : > "$STUB_LOG"; : > "$CURL_LOG"
}

# out.log = lo que ve la terminal;  $APP/.deploy.log = log propio del script.
run() { PATH="$ROOT/bin:$PATH" APP_DIR="$APP" DEPLOY_LOCK="$LOCKF" HEALTH_TRIES=2 HEALTH_DELAY=0 bash "$SCRIPT" > "$APP/../out.log" 2>&1 && RC=0 || RC=$?; }
check() { if eval "$2"; then echo "  ok    $1"; else echo "  FALLA $1"; FAILS=$((FAILS + 1)); fi; }
id() { cat "$APP/$1/BUILD_ID" 2>/dev/null; }
app() { cat "$APP/app.txt"; }
reloads() { grep -c '^reload' "$STUB_LOG" || true; }
said() { grep -q "$1" "$APP/.deploy.log"; }
clean() { [ -z "$(git -C "$APP" status --porcelain --untracked-files=no)" ]; }
untouched() { [ "$(id .next)" = old ] && [ ! -d "$APP/.next-prev" ] && [ "$(reloads)" = 0 ] && [ ! -e "$LOCKF" ]; }

echo "1) build fallido"
setup fail; FAIL_BUILD=1 run
check "sale con error"                   '[ $RC -ne 0 ]'
check ".next intacto, sin pm2, sin lock" 'untouched'
check "código vuelve al commit anterior" '[ "$(app)" = v1 ] && clean'

echo "2) deploy correcto"
setup ok; run
check "sale 0"                           '[ $RC -eq 0 ]'
check "intercambio"                      '[ "$(id .next)" = new ] && [ "$(id .next-prev)" = old ] && [ ! -d "$APP/.next-build" ]'
check "código nuevo y árbol limpio"      '[ "$(app)" = v2 ] && clean'
check "un reload, lock libre"            '[ "$(reloads)" = 1 ] && [ ! -e "$LOCKF" ]'

echo "3) la versión nueva no da 200"
setup bad; BAD_NEW=1 run
check "sale con error"                   '[ $RC -ne 0 ]'
check "rollback de .next"                '[ "$(id .next)" = old ] && [ "$(id .next-failed)" = new ]'
check "rollback de código"               '[ "$(app)" = v1 ] && clean'
check "recarga dos veces y lo informa"   '[ "$(reloads)" = 2 ] && said "rollback OK"'
check "libera el lock"                   '[ ! -e "$LOCKF" ]'

echo "4) lock ocupado"
setup lock; echo otro > "$LOCKF"; run
check "sale con error"                   '[ $RC -ne 0 ]'
check "no toca nada ni borra el lock ajeno" '[ "$(id .next)" = old ] && [ "$(app)" = v1 ] && [ "$(cat "$LOCKF")" = otro ]'

echo "5) schema cambiado sin SCHEMA_APPLIED"
SCHEMA=1 setup schema; run
check "se detiene antes del merge"       '[ $RC -ne 0 ] && [ "$(app)" = v1 ] && untouched'
SCHEMA_APPLIED=1 run
check "con SCHEMA_APPLIED=1 despliega"   '[ $RC -eq 0 ] && [ "$(id .next)" = new ]'

echo "6) P1-1 log propio"
setup log; run
check "marca con fecha, salida de npm y resultado en .deploy.log" 'grep -qE "^===== deploy [0-9]{4}-[0-9]{2}-[0-9]{2} " "$APP/.deploy.log" && said "npm-stub run build" && said "OK:"'
check "la terminal dice dónde está el log y no recibe el ruido"   'grep -q "log completo" "$APP/../out.log" && grep -q "OK:" "$APP/../out.log" && ! grep -q "npm-stub" "$APP/../out.log"'
run
check "el log se acumula"                '[ "$(grep -c "^===== deploy" "$APP/.deploy.log")" = 2 ]'

echo "7) P1-2 cambian dependencias"
for f in package.json package-lock.json; do
  DEPS=$f setup "deps-$f"; run
  check "$f: se detiene antes del merge" '[ $RC -ne 0 ] && [ "$(app)" = v1 ] && untouched && said "DEPS_OK=1"'
  DEPS_OK=1 run
  check "$f: con DEPS_OK=1 despliega"    '[ $RC -eq 0 ] && [ "$(id .next)" = new ]'
done

echo "8) P2-2 _buildManifest.js del BUILD_ID nuevo"
setup manifest-ok; run
check "se verifica el manifiesto nuevo"  'grep -q "/_next/static/new/_buildManifest.js" "$CURL_LOG"'
setup manifest-bad; NO_MANIFEST=1 run
check "sin manifiesto: rollback"         '[ $RC -ne 0 ] && [ "$(id .next)" = old ] && [ "$(app)" = v1 ] && said "rollback OK"'
check "el rollback verifica el viejo"    'grep -q "/_next/static/old/_buildManifest.js" "$CURL_LOG"'

echo "9) P2-4 nada que desplegar"
setup nada; run; run
check "sale 0 y lo dice"                 '[ $RC -eq 0 ] && said "nada que desplegar"'
check "no toca .next ni .next-prev"      '[ "$(id .next)" = new ] && [ "$(id .next-prev)" = old ] && [ "$(reloads)" = 1 ] && [ ! -e "$LOCKF" ]'

echo "10) P2-5 rama y cambios locales"
setup rama; git -C "$APP" checkout -q -b otra; run
check "fuera de main aborta"             '[ $RC -ne 0 ] && untouched && said "solo corre en main"'
setup sucio; echo local > "$APP/app.txt"; run
check "cambio local aborta y se conserva" '[ $RC -ne 0 ] && [ "$(app)" = local ] && untouched'
setup lockfile; echo local > "$APP/package-lock.json"; run
check "package-lock local también aborta y se conserva" '[ $RC -ne 0 ] && [ "$(cat "$APP/package-lock.json")" = local ] && untouched'
setup suelto; echo x > "$APP/sin-versionar.txt"; run
check "un archivo sin versionar no bloquea" '[ $RC -eq 0 ] && [ "$(id .next)" = new ]'

echo "11) A: el rollback deja limpio lo que npm install reescribe"
setup lock-build; DIRTY_LOCK=1 FAIL_BUILD=1 run
check "build fallido: árbol limpio"      '[ $RC -ne 0 ] && [ "$(app)" = v1 ] && clean'
setup lock-health; DIRTY_LOCK=1 BAD_NEW=1 run
check "rollback tras no-200: árbol limpio" '[ $RC -ne 0 ] && [ "$(id .next)" = old ] && clean'
DIRTY_LOCK=1 run
check "el siguiente deploy no aborta"    '[ $RC -eq 0 ] && [ "$(id .next)" = new ] && clean'

echo "12) B: .next/.commit y FORCE"
setup commit; run
commit() { cat "$APP/.next/.commit" 2>/dev/null; }
check ".next/.commit = commit compilado" '[ "$(commit)" = "$(git -C "$APP" rev-parse HEAD)" ]'
FORCE=1 run
check "FORCE=1 recompila sin commits nuevos" '[ $RC -eq 0 ] && [ "$(reloads)" = 2 ] && [ "$(id .next-prev)" = new ]'
echo otro-commit > "$APP/.next/.commit"; run
check "sin commits nuevos pero .next de otro commit: compila" '[ $RC -eq 0 ] && [ "$(reloads)" = 3 ] && [ "$(commit)" = "$(git -C "$APP" rev-parse HEAD)" ]'
setup pull; git -C "$APP" pull -q --ff-only; run
check "pull manual previo (sin .commit): compila" '[ $RC -eq 0 ] && [ "$(id .next)" = new ]'

rm -rf "$ROOT"
echo; [ "$FAILS" = 0 ] && echo "TODO OK" || { echo "$FAILS comprobaciones fallaron"; exit 1; }
