-- Lote 4 (seguimiento): bloqueos seguidos por usuario en una tableta. Aditiva: una columna con valor por defecto.
-- Al tercer bloqueo seguido el usuario queda bloqueado en esa tableta hasta que el administrador le reinicie el PIN.
ALTER TABLE `restaurante_tablet_attempts` ADD COLUMN `lock_count` INTEGER NOT NULL DEFAULT 0;
