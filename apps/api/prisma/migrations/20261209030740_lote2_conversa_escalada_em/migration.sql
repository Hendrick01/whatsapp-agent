-- AlterTable
ALTER TABLE "conversas" ADD COLUMN     "escalada_em" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "conversas_clinica_id_escalada_em_idx" ON "conversas"("clinica_id", "escalada_em");

-- Preenche o passado (Lote 2). So as conversas que com certeza chegaram a
-- gente: ainda na fila, assumidas, ou com resposta de atendente. As encerradas
-- sem nenhuma resposta ficam nulas, porque nao da para separar o paciente
-- esquecido do bot que encerrou sozinho (fora do horario, recusa).
-- O instante e a ultima mensagem do bot antes da primeira do atendente (o
-- aviso de transferencia); sem mensagem do bot, o paciente dispensou a
-- triagem e a conversa ja nasceu esperando gente.
UPDATE "conversas" c
SET "escalada_em" = COALESCE(
  (
    SELECT MAX(m."enviada_em")
    FROM "mensagens" m
    WHERE m."conversa_id" = c."id"
      AND m."remetente" = 'BOT'
      AND m."enviada_em" <= COALESCE(
        (
          SELECT MIN(a."enviada_em")
          FROM "mensagens" a
          WHERE a."conversa_id" = c."id" AND a."remetente" = 'ATENDENTE'
        ),
        'infinity'::timestamp
      )
  ),
  c."criado_em"
)
WHERE c."escalada_em" IS NULL
  AND (
    c."status" IN ('AGUARDANDO', 'EM_ATENDIMENTO')
    OR c."atendente_id" IS NOT NULL
    OR EXISTS (
      SELECT 1 FROM "mensagens" a
      WHERE a."conversa_id" = c."id" AND a."remetente" = 'ATENDENTE'
    )
  );
