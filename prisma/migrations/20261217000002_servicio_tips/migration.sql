-- Servicio inteligente F1 (Carlos, 2026-12-17): rituales del negocio y checklist cumplido por cuenta.
-- 1. servicio_rituales: lo que el equipo hace en cada momento de la cuenta (editable en Configuración › Servicio).
-- 2. servicio_checks: quién marcó qué ritual, en qué cuenta y a qué hora (cuenta_id sin FK: el borrador se borra al cobrar).
-- Solo tablas nuevas: ninguna columna existente cambia.
-- CreateTable
CREATE TABLE `servicio_rituales` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `texto` VARCHAR(120) NOT NULL,
    `momento` VARCHAR(20) NOT NULL,
    `activo` BOOLEAN NOT NULL DEFAULT true,
    `orden` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `servicio_rituales_business_id_orden_idx`(`business_id`, `orden`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `servicio_checks` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `cuenta_id` INTEGER NOT NULL,
    `cuenta_etiqueta` VARCHAR(60) NOT NULL,
    `ritual_id` INTEGER NULL,
    `ritual_texto` VARCHAR(120) NOT NULL,
    `momento` VARCHAR(20) NOT NULL,
    `estado` VARCHAR(10) NOT NULL,
    `user_id` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `servicio_checks_business_id_user_id_created_at_idx`(`business_id`, `user_id`, `created_at`),
    INDEX `servicio_checks_business_id_cuenta_id_idx`(`business_id`, `cuenta_id`),
    UNIQUE INDEX `servicio_checks_cuenta_id_ritual_id_key`(`cuenta_id`, `ritual_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `servicio_rituales` ADD CONSTRAINT `servicio_rituales_business_id_fkey` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `servicio_checks` ADD CONSTRAINT `servicio_checks_business_id_fkey` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `servicio_checks` ADD CONSTRAINT `servicio_checks_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `servicio_checks` ADD CONSTRAINT `servicio_checks_ritual_id_fkey` FOREIGN KEY (`ritual_id`) REFERENCES `servicio_rituales`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

