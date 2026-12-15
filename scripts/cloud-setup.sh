#!/usr/bin/env bash
# Preparación del entorno de Claude Code en la nube (claude.ai/code): "Setup script" = `bash scripts/cloud-setup.sh`.
# Deja listo: dependencias, Prisma, MariaDB local con base TEMPORAL, .env.local de prueba, Playwright y graphify.
# Idempotente: se puede correr N veces. NO lee ni copia ningún .env real ni ningún secreto de producción.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# Toda la salida también va a /tmp/cloud-setup.log: sirve para certificar la línea final "listo en Ns".
exec > >(tee /tmp/cloud-setup.log) 2>&1
START=$(date +%s)
log() { printf '\n[cloud-setup] %s\n' "$*"; }

DB_NAME=activopos_cloud_tmp
DB_USER=activopos_cloud
SUDO=""
[ "$(id -u)" -eq 0 ] || SUDO="sudo"

# ── 1. MariaDB local (solo escucha en 127.0.0.1) ────────────────────────────────
if ! command -v mariadbd >/dev/null 2>&1 && ! command -v mysqld >/dev/null 2>&1; then
  log "instalando MariaDB"
  export DEBIAN_FRONTEND=noninteractive
  $SUDO apt-get update -qq
  $SUDO apt-get install -y -qq mariadb-server mariadb-client openssl >/dev/null
fi

if ! $SUDO mysqladmin ping >/dev/null 2>&1; then
  log "arrancando MariaDB"
  $SUDO service mariadb start >/dev/null 2>&1 || $SUDO service mysql start >/dev/null 2>&1 || {
    $SUDO mkdir -p /run/mysqld && $SUDO chown mysql:mysql /run/mysqld
    $SUDO nohup mysqld_safe --bind-address=127.0.0.1 >/tmp/mariadb.log 2>&1 &
  }
  for _ in $(seq 1 30); do $SUDO mysqladmin ping >/dev/null 2>&1 && break; sleep 1; done
  $SUDO mysqladmin ping >/dev/null 2>&1 || { echo "MariaDB no arrancó (ver /tmp/mariadb.log)"; exit 1; }
fi

# ── 2. .env.local de PRUEBA (se conserva si ya existe: la contraseña no cambia entre corridas) ──
if [ -f .env.local ] && grep -q '^DB_PASSWORD=' .env.local; then
  DB_PASS=$(grep '^DB_PASSWORD=' .env.local | head -1 | cut -d= -f2-)
else
  DB_PASS=$(openssl rand -hex 16)
  JWT_SECRET=$(openssl rand -hex 32)
  cat > .env.local <<EOF
# Generado por scripts/cloud-setup.sh — SOLO pruebas en la nube. Ningún valor viene de producción.
DATABASE_URL=mysql://${DB_USER}:${DB_PASS}@127.0.0.1:3306/${DB_NAME}
DB_HOST=127.0.0.1
DB_USER=${DB_USER}
DB_PASSWORD=${DB_PASS}
DB_NAME=${DB_NAME}
DB_POOL=5
JWT_SECRET=${JWT_SECRET}
# SMTP sin configurar a propósito: el envío de correo falla en el log y la reserva sigue (no hay correo real).
EOF
  chmod 600 .env.local
fi

# ── 3. Base temporal + usuario limitado a esa base y a localhost ───────────────────────────
log "creando base ${DB_NAME}"
$SUDO mysql <<SQL
CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` CHARACTER SET utf8mb4;
CREATE USER IF NOT EXISTS '${DB_USER}'@'localhost' IDENTIFIED BY '${DB_PASS}';
CREATE USER IF NOT EXISTS '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${DB_PASS}';
ALTER USER '${DB_USER}'@'localhost' IDENTIFIED BY '${DB_PASS}';
ALTER USER '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${DB_PASS}';
GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO '${DB_USER}'@'localhost';
GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO '${DB_USER}'@'127.0.0.1';
-- Las specs (tests/alta-helpers.ts) consultan con \`mysql -uroot -h127.0.0.1\` sin clave: root sin clave SOLO por loopback.
CREATE USER IF NOT EXISTS 'root'@'127.0.0.1' IDENTIFIED BY '';
GRANT ALL PRIVILEGES ON *.* TO 'root'@'127.0.0.1' WITH GRANT OPTION;
-- MariaDB resuelve 127.0.0.1 como root@localhost (unix_socket) y el login por TCP daba "Access denied": se permite también clave vacía.
-- Sandbox desechable con MariaDB solo en loopback; nunca replicar esto fuera de la nube.
ALTER USER 'root'@'localhost' IDENTIFIED VIA unix_socket OR mysql_native_password USING PASSWORD('');
FLUSH PRIVILEGES;
SQL

# ── 4. Dependencias, Prisma y esquema ─────────────────────────────────────────────────────
log "npm ci"
npm ci --legacy-peer-deps --no-audit --no-fund
log "prisma generate + db push"
set -a; . ./.env.local; set +a
npx prisma generate
npx prisma db push
# Semilla mínima (negocio 80 / admin 79 / medios de pago / tasa): lo que las specs asumen del tenant base. Sin datos reales.
mysql -uroot -h127.0.0.1 "${DB_NAME}" < scripts/cloud-seed.sql

# next-env.d.ts lo genera `next dev`/`next build` y está en .gitignore: sin él `tsc` falla con los imports de imágenes (.jpg).
if [ ! -f next-env.d.ts ]; then
  printf '/// <reference types="next" />\n/// <reference types="next/image-types/global" />\n\n// NOTE: This file should not be edited\n// see https://nextjs.org/docs/basic-features/typescript for more information.\n' > next-env.d.ts
fi

# ── 5. Playwright ────────────────────────────────────────────────────────────────────────
log "playwright chromium"
npx playwright install --with-deps chromium

# ── 6. graphify (los hooks del repo lo exigen solo si existe; sin él se omite sin bloquear) ─
if ! command -v graphify >/dev/null 2>&1; then
  log "instalando graphify (PyPI: graphifyy)"
  { pip3 install --quiet graphifyy || pip install --quiet graphifyy; } 2>/dev/null \
    || echo "[cloud-setup] graphify no se pudo instalar: se omite (los hooks no bloquean sin él)"
fi

# ── 7. Plugins de Claude Code (best-effort: .claude/settings.json los HABILITA, pero no los registra ni instala solos) ──
if command -v claude >/dev/null 2>&1; then
  log "plugins de Claude Code (best-effort)"
  for m in affaan-m/ECC DietrichGebert/ponytail JuliusBrussee/caveman nextlevelbuilder/ui-ux-pro-max-skill; do
    timeout 120 claude plugin marketplace add "$m" >/dev/null 2>&1 || echo "[cloud-setup] marketplace $m no se pudo añadir: se omite"
  done
  for p in ecc@ecc ponytail@ponytail caveman@caveman ui-ux-pro-max@ui-ux-pro-max-skill \
           security-guidance@claude-plugins-official code-review@claude-plugins-official superpowers@claude-plugins-official \
           frontend-design@claude-plugins-official playwright@claude-plugins-official; do
    timeout 150 claude plugin install "$p" >/dev/null 2>&1 || echo "[cloud-setup] plugin $p no se pudo instalar: se omite"
  done
  git checkout -- .claude/settings.json 2>/dev/null || true   # el CLI de plugins lo modifica al instalar; se restaura
fi

log "listo en $(( $(date +%s) - START ))s — usar: TEST_DB=${DB_NAME} E2E_BASE_URL=http://localhost:3001 npx playwright test <spec>"
