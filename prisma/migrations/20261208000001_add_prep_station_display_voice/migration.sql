-- Lote 3 (cocina visual y con voz). Aditivo: dos columnas con default; los puntos de preparación existentes quedan en modo texto y sin voz.
ALTER TABLE `prep_stations` ADD COLUMN `display_mode` VARCHAR(10) NOT NULL DEFAULT 'texto', ADD COLUMN `voice_enabled` BOOLEAN NOT NULL DEFAULT false;
