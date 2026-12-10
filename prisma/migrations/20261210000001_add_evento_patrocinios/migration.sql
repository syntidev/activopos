-- AlterTable
ALTER TABLE `businesses` ADD COLUMN `evento_enabled` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `eventos` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `slug` VARCHAR(50) NOT NULL,
    `nombre` VARCHAR(120) NOT NULL,
    `edicion` INTEGER NOT NULL,
    `fecha_evento` DATE NOT NULL,
    `tema` ENUM('clasico', 'vdv2027') NOT NULL DEFAULT 'clasico',
    `activo` BOOLEAN NOT NULL DEFAULT true,
    `cifras` JSON NULL,
    `datos_pago` JSON NULL,
    `whatsapp_contacto` VARCHAR(30) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `eventos_business_id_slug_key`(`business_id`, `slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `activos_patrocinio` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `evento_id` INTEGER NOT NULL,
    `tipo` ENUM('web', 'fisico') NOT NULL,
    `nombre` VARCHAR(120) NOT NULL,
    `ubicacion` VARCHAR(30) NULL,
    `precio_usd` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    `cupos` INTEGER NOT NULL DEFAULT 1,
    `orden` INTEGER NOT NULL DEFAULT 0,
    `activo` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `activos_patrocinio_evento_id_idx`(`evento_id`),
    INDEX `activos_patrocinio_business_id_idx`(`business_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `patrocinio_niveles` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `evento_id` INTEGER NOT NULL,
    `nombre` VARCHAR(80) NOT NULL,
    `precio_temporada_usd` DECIMAL(10, 2) NOT NULL,
    `precio_mensual_usd` DECIMAL(10, 2) NULL,
    `cupos_max` INTEGER NOT NULL,
    `orden` INTEGER NOT NULL DEFAULT 0,
    `tamano` ENUM('grande', 'mediano', 'pequeno') NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `patrocinio_niveles_evento_id_idx`(`evento_id`),
    INDEX `patrocinio_niveles_business_id_idx`(`business_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `patrocinio_nivel_activos` (
    `business_id` INTEGER NOT NULL,
    `nivel_id` INTEGER NOT NULL,
    `activo_id` INTEGER NOT NULL,

    PRIMARY KEY (`nivel_id`, `activo_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `patrocinios` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `evento_id` INTEGER NOT NULL,
    `nivel_id` INTEGER NULL,
    `empresa` VARCHAR(120) NOT NULL,
    `contacto_nombre` VARCHAR(120) NOT NULL,
    `telefono` VARCHAR(30) NOT NULL,
    `email` VARCHAR(160) NULL,
    `rif` VARCHAR(20) NULL,
    `logo_path` VARCHAR(500) NULL,
    `sin_logo` BOOLEAN NOT NULL DEFAULT false,
    `pide_diseno` BOOLEAN NOT NULL DEFAULT false,
    `url_destino` VARCHAR(500) NULL,
    `frase` VARCHAR(80) NULL,
    `estado` ENUM('solicitud', 'pendiente_pago', 'activo', 'vencido', 'rechazado', 'retirado') NOT NULL DEFAULT 'solicitud',
    `motivo_rechazo` VARCHAR(300) NULL,
    `modalidad` ENUM('temporada', 'mensual') NOT NULL DEFAULT 'temporada',
    `precio_usd` DECIMAL(10, 2) NOT NULL,
    `dias_gracia` INTEGER NOT NULL DEFAULT 5,
    `vigente_desde` DATE NULL,
    `vigente_hasta` DATE NULL,
    `reporte_token_hash` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `patrocinios_reporte_token_hash_key`(`reporte_token_hash`),
    INDEX `patrocinios_evento_id_estado_idx`(`evento_id`, `estado`),
    INDEX `patrocinios_business_id_idx`(`business_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `patrocinio_activos` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `patrocinio_id` INTEGER NOT NULL,
    `activo_id` INTEGER NOT NULL,
    `suelto` BOOLEAN NOT NULL DEFAULT false,
    `estado_entrega` ENUM('pendiente', 'entregado') NOT NULL DEFAULT 'pendiente',
    `nota` VARCHAR(300) NULL,

    UNIQUE INDEX `patrocinio_activos_patrocinio_id_activo_id_key`(`patrocinio_id`, `activo_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `patrocinio_cuotas` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `patrocinio_id` INTEGER NOT NULL,
    `periodo` VARCHAR(9) NOT NULL,
    `monto_usd` DECIMAL(10, 2) NOT NULL,
    `pagado` BOOLEAN NOT NULL DEFAULT false,
    `pagado_at` DATETIME(3) NULL,

    INDEX `patrocinio_cuotas_business_id_pagado_idx`(`business_id`, `pagado`),
    UNIQUE INDEX `patrocinio_cuotas_patrocinio_id_periodo_key`(`patrocinio_id`, `periodo`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `patrocinio_pagos` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `business_id` INTEGER NOT NULL,
    `cuota_id` INTEGER NOT NULL,
    `monto_usd` DECIMAL(10, 2) NOT NULL,
    `metodo` VARCHAR(30) NOT NULL,
    `referencia` VARCHAR(80) NULL,
    `fecha` DATE NOT NULL,
    `anulado` BOOLEAN NOT NULL DEFAULT false,
    `motivo_anulacion` VARCHAR(300) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `patrocinio_pagos_cuota_id_idx`(`cuota_id`),
    INDEX `patrocinio_pagos_business_id_idx`(`business_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `eventos` ADD CONSTRAINT `eventos_business_id_fkey` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `activos_patrocinio` ADD CONSTRAINT `activos_patrocinio_evento_id_fkey` FOREIGN KEY (`evento_id`) REFERENCES `eventos`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `patrocinio_niveles` ADD CONSTRAINT `patrocinio_niveles_evento_id_fkey` FOREIGN KEY (`evento_id`) REFERENCES `eventos`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `patrocinio_nivel_activos` ADD CONSTRAINT `patrocinio_nivel_activos_nivel_id_fkey` FOREIGN KEY (`nivel_id`) REFERENCES `patrocinio_niveles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `patrocinio_nivel_activos` ADD CONSTRAINT `patrocinio_nivel_activos_activo_id_fkey` FOREIGN KEY (`activo_id`) REFERENCES `activos_patrocinio`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `patrocinios` ADD CONSTRAINT `patrocinios_evento_id_fkey` FOREIGN KEY (`evento_id`) REFERENCES `eventos`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `patrocinios` ADD CONSTRAINT `patrocinios_nivel_id_fkey` FOREIGN KEY (`nivel_id`) REFERENCES `patrocinio_niveles`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `patrocinio_activos` ADD CONSTRAINT `patrocinio_activos_patrocinio_id_fkey` FOREIGN KEY (`patrocinio_id`) REFERENCES `patrocinios`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `patrocinio_activos` ADD CONSTRAINT `patrocinio_activos_activo_id_fkey` FOREIGN KEY (`activo_id`) REFERENCES `activos_patrocinio`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `patrocinio_cuotas` ADD CONSTRAINT `patrocinio_cuotas_patrocinio_id_fkey` FOREIGN KEY (`patrocinio_id`) REFERENCES `patrocinios`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `patrocinio_pagos` ADD CONSTRAINT `patrocinio_pagos_cuota_id_fkey` FOREIGN KEY (`cuota_id`) REFERENCES `patrocinio_cuotas`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

