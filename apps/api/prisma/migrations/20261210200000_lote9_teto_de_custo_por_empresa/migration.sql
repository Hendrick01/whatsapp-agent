-- Lote 9: teto do custo da Meta no mes, por empresa. Nulo = vale o
-- META_ALERTA_CUSTO_MES da plataforma; 0 = sem aviso para esta empresa.
ALTER TABLE "clinicas" ADD COLUMN "teto_custo_meta_mes" DECIMAL(10,2);
