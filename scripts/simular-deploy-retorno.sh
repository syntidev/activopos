#!/usr/bin/env bash
# Simulación en seco del punto de retorno de scripts/deploy.sh (no toca el VPS ni este repo).
# Uso: bash scripts/simular-deploy-retorno.sh   → sale 0 si los 4 casos dan el PREV esperado.
set -Eeuo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
git init -q -b main --bare "$T/origin.git"
git clone -q "$T/origin.git" "$T/vps" 2>/dev/null; cd "$T/vps"
git config user.email t@t; git config user.name t; git checkout -qb main
c() { echo "$1" > f; git add f; git commit -qm "$1"; }
c A; c B; git push -q origin main
SERVIDO="$(git rev-parse HEAD)"                       # B: lo que sirve el sitio
mkdir .next; echo "$SERVIDO" > .next/.commit
git clone -q "$T/origin.git" "$T/dev" 2>/dev/null; (cd "$T/dev"; git config user.email t@t; git config user.name t; echo C > f; git commit -qam C; git push -q origin main)
git fetch -q origin

DEPLOY_SOURCE_ONLY=1 source "$AQUI/deploy.sh"
caso() { # nombre esperado
  pending="$(git rev-list --count HEAD..origin/main)"; built="$(cat .next/.commit 2>/dev/null || true)"
  resolver_prev
  [ "$PREV" = "$2" ] && echo "OK   $1 → ${PREV:0:7} [$PREV_ORIGEN]" || { echo "FALLA $1: PREV=${PREV:0:7}, esperado ${2:0:7}"; exit 1; }
}
caso "1 sin merge previo (el script mergea)" "$SERVIDO"
git merge -q origin/main --no-ff -m "merge a mano"    # Carlos mergea a mano: HEAD = commit nuevo
caso "2 merge a mano, .next/.commit presente" "$SERVIDO"
rm .next/.commit
caso "3 merge a mano, sin .next/.commit (ORIG_HEAD/reflog)" "$SERVIDO"
echo "$(git rev-parse HEAD)" > .next/.commit
caso "4 ya desplegado (built = HEAD)" "$(git rev-parse HEAD)"
echo "simulación OK"
