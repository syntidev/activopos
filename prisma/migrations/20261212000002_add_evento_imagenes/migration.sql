-- AlterTable: imagenes del sitio (portada y kit, subidas desde el panel) y version de la vista previa firmada; sin backfill.
ALTER TABLE `eventos` ADD COLUMN `imagenes` JSON NULL,
    ADD COLUMN `preview_version` INTEGER NOT NULL DEFAULT 0;
