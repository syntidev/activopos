#!/usr/bin/env bash
# Cron del puente Kredix: reintenta los envíos pendientes/en error (espera creciente 1, 5, 15, 60 min y luego cada 6 h; la decide
# el servidor). Llama al endpoint interno con su propio secreto; no necesita sesión ni toca la base directo.
#   */5 * * * * /var/www/activopos/scripts/kredix-reintentos.sh >> /var/log/activopos-kredix.log 2>&1
# Variables: APP_DIR (por defecto /var/www/activopos), KREDIX_REINTENTOS_URL (por defecto http://localhost:3003).
set -euo pipefail
APP_DIR="${APP_DIR:-/var/www/activopos}"
URL="${KREDIX_REINTENTOS_URL:-http://localhost:3003}/api/integraciones/kredix/reintentar"
# Durante un deploy la app está parada: no se intenta (mismo candado que el healthcheck).
[ -f /var/lock/activopos-deploy.lock ] && exit 0
SECRET="${KREDIX_CRON_SECRET:-$(grep -h '^KREDIX_CRON_SECRET=' "$APP_DIR/.env.production" "$APP_DIR/.env" 2>/dev/null | head -1 | cut -d= -f2- | tr -d "\"'")}"
if [ -z "$SECRET" ]; then echo "$(date -Is) KREDIX_CRON_SECRET no definido: no se reintenta"; exit 0; fi
echo "$(date -Is) $(curl -sS -m 120 -X POST -H "Authorization: Bearer $SECRET" "$URL")"
