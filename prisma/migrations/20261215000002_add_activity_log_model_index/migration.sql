-- Índice para leer la bitácora por objeto (lo marchado de una cuenta del Modo Caja, la historia de un pedido):
-- WHERE business_id = ? AND model_type = ? AND model_id = ?. Sin él, cada consulta recorre toda la bitácora del negocio.
-- CreateIndex
CREATE INDEX `activity_logs_business_id_model_type_model_id_idx` ON `activity_logs`(`business_id`, `model_type`, `model_id`);
