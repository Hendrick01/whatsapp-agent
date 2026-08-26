-- DropIndex
DROP INDEX "clientes_clinica_id_status_funil_idx";

-- CreateIndex
CREATE INDEX "clientes_clinica_id_status_funil_atualizado_em_idx" ON "clientes"("clinica_id", "status_funil", "atualizado_em");

-- CreateIndex
CREATE INDEX "clientes_clinica_id_atualizado_em_idx" ON "clientes"("clinica_id", "atualizado_em");

-- CreateIndex
CREATE INDEX "clientes_clinica_id_criado_em_idx" ON "clientes"("clinica_id", "criado_em");

-- CreateIndex
CREATE INDEX "conversas_clinica_id_criado_em_idx" ON "conversas"("clinica_id", "criado_em");

