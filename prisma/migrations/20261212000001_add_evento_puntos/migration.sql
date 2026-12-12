-- AlterTable
ALTER TABLE `patrocinios` ADD COLUMN `publicado_hasta` DATE NULL,
    ADD COLUMN `publicado_nota` VARCHAR(200) NULL,
    ADD COLUMN `publicado_organizador` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `evento_puntos` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `evento_id` INTEGER NOT NULL,
    `numero` INTEGER NOT NULL,
    `nombre` VARCHAR(60) NOT NULL,
    `km` DECIMAL(5, 1) NOT NULL DEFAULT 0,
    `lugar` VARCHAR(120) NOT NULL DEFAULT '',
    `referencia` VARCHAR(200) NULL,
    `servicios` JSON NOT NULL,
    `lat` DECIMAL(9, 6) NULL,
    `lng` DECIMAL(9, 6) NULL,
    `visible` BOOLEAN NOT NULL DEFAULT false,
    `orden` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `evento_puntos_business_id_idx`(`business_id`),
    UNIQUE INDEX `evento_puntos_evento_id_numero_key`(`evento_id`, `numero`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `evento_punto_marcas` (
    `punto_id` INTEGER NOT NULL,
    `patrocinio_id` INTEGER NOT NULL,
    `business_id` INTEGER NOT NULL,
    `principal` BOOLEAN NOT NULL DEFAULT false,
    `orden` INTEGER NOT NULL DEFAULT 0,

    INDEX `evento_punto_marcas_patrocinio_id_idx`(`patrocinio_id`),
    INDEX `evento_punto_marcas_business_id_idx`(`business_id`),
    PRIMARY KEY (`punto_id`, `patrocinio_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `evento_puntos` ADD CONSTRAINT `evento_puntos_evento_id_fkey` FOREIGN KEY (`evento_id`) REFERENCES `eventos`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `evento_punto_marcas` ADD CONSTRAINT `evento_punto_marcas_punto_id_fkey` FOREIGN KEY (`punto_id`) REFERENCES `evento_puntos`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `evento_punto_marcas` ADD CONSTRAINT `evento_punto_marcas_patrocinio_id_fkey` FOREIGN KEY (`patrocinio_id`) REFERENCES `patrocinios`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

