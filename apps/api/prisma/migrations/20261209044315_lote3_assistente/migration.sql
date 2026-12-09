-- AlterTable
ALTER TABLE "clinicas" ADD COLUMN     "assistente" JSONB;

-- CreateTable
CREATE TABLE "sugestoes_do_assistente" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "conversa_id" UUID NOT NULL,
    "mensagem_id" UUID NOT NULL,
    "modo" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "assunto" TEXT,
    "enviada_sozinha" BOOLEAN NOT NULL DEFAULT false,
    "motivo" TEXT,
    "usada" BOOLEAN NOT NULL DEFAULT false,
    "resposta_do_atendente" TEXT,
    "respondida_em" TIMESTAMP(3),
    "duracao_ms" INTEGER NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sugestoes_do_assistente_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sugestoes_do_assistente_mensagem_id_key" ON "sugestoes_do_assistente"("mensagem_id");

-- CreateIndex
CREATE INDEX "sugestoes_do_assistente_conversa_id_criado_em_idx" ON "sugestoes_do_assistente"("conversa_id", "criado_em");

-- CreateIndex
CREATE INDEX "sugestoes_do_assistente_clinica_id_criado_em_idx" ON "sugestoes_do_assistente"("clinica_id", "criado_em");

-- AddForeignKey
ALTER TABLE "sugestoes_do_assistente" ADD CONSTRAINT "sugestoes_do_assistente_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sugestoes_do_assistente" ADD CONSTRAINT "sugestoes_do_assistente_conversa_id_fkey" FOREIGN KEY ("conversa_id") REFERENCES "conversas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sugestoes_do_assistente" ADD CONSTRAINT "sugestoes_do_assistente_mensagem_id_fkey" FOREIGN KEY ("mensagem_id") REFERENCES "mensagens"("id") ON DELETE CASCADE ON UPDATE CASCADE;
