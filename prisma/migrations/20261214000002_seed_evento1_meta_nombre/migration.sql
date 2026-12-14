-- Datos (separado del DDL): la meta del evento 1 es El Valle. No pisa un valor ya cargado desde el panel.
UPDATE `eventos` SET `meta_nombre` = 'El Valle' WHERE `id` = 1 AND `meta_nombre` IS NULL;
