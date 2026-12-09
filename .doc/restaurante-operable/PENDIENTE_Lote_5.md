# Pendiente del Lote 5 — Tableta compartida con PIN

Origen: revisión de seguridad del Lote 4 (2026-12-08). Nada de esto está implementado; se decidió dejarlo para el Lote 5.

## 1. Revocación de la tableta en las APIs

- Hoy la revocación de una tableta se revisa solo en `src/app/(dashboard)/layout.tsx` (al abrir o cambiar de pantalla) y en `/api/auth/tableta/estado` (aviso cada 60 s del cliente).
- Las rutas de `/api/*` aceptan una sesión por PIN (JWT con `tabletId`) aunque su tableta ya esté revocada, hasta que el token venza (8 h).
- Riesgo real: una cookie de sesión copiada de una tableta revocada sigue sirviendo en las APIs.
- Hacer: revisar `session.tabletId` → tableta no revocada en un punto central (por ejemplo en `getSession()` o en los helpers de acceso de las APIs), no solo en el layout.

## 2. Cierre por inactividad del lado del servidor

- Hoy el cierre por inactividad (por defecto 5 min, configurable por tableta) lo hace solo el navegador (`TabletaSesion`). El JWT dura 8 h.
- Si la cookie de sesión sale de la tableta, el cierre por inactividad no aplica.
- Hacer: vencimiento corto de la sesión por PIN, igual a `idle_minutes`, que se renueve con la actividad.

## Ya resuelto en el seguimiento del Lote 4

- Reinicio del bloqueo vencido en una sola operación condicional (ráfagas al vencer).
- Tercer bloqueo seguido → usuario bloqueado en esa tableta hasta que el administrador reinicie su PIN (`lock_count`).
