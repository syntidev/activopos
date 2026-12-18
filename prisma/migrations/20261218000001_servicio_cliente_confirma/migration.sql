-- Servicio verificable (2026-12-18): el cliente confirma en /opina si se cumplió un ritual de su mesa.
-- NULL = no se le preguntó o no respondió; 1 = sí; 0 = no. Solo esto cuenta como ritual verificado.
ALTER TABLE `servicio_checks` ADD COLUMN `cliente_confirma` BOOLEAN NULL;
