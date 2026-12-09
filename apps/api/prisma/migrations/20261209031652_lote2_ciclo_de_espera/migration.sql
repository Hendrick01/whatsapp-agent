-- AlterTable
ALTER TABLE "conversas" ADD COLUMN     "alerta_supervisao_em" TIMESTAMP(3),
ADD COLUMN     "espera_desde" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "conversas_status_espera_desde_idx" ON "conversas"("status", "espera_desde");

-- Preenche a espera de quem esta na fila ou em atendimento agora (Lote 2): a
-- primeira mensagem do paciente depois da ultima resposta de atendente. Quem ja
-- foi respondido fica sem espera.
UPDATE "conversas" c
SET "espera_desde" = (
  SELECT MIN(m."enviada_em")
  FROM "mensagens" m
  WHERE m."conversa_id" = c."id"
    AND m."remetente" = 'CLIENTE'
    AND m."enviada_em" > COALESCE(
      (
        SELECT MAX(a."enviada_em")
        FROM "mensagens" a
        WHERE a."conversa_id" = c."id" AND a."remetente" = 'ATENDENTE'
      ),
      '-infinity'::timestamp
    )
)
WHERE c."status" IN ('AGUARDANDO', 'EM_ATENDIMENTO');

-- Aviso antigo de quem nao esta mais esperando nao vale para o proximo ciclo.
UPDATE "conversas" SET "alerta_sem_resposta_em" = NULL WHERE "espera_desde" IS NULL;
