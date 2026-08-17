-- CreateEnum
CREATE TYPE "TipoEventoWebhook" AS ENUM ('MENSAGEM_RECEBIDA', 'STATUS_MENSAGEM', 'OUTRO');

-- AlterTable
ALTER TABLE "clinicas" ADD COLUMN     "meta_phone_number_id" TEXT,
ADD COLUMN     "meta_waba_id" TEXT;

-- CreateTable
CREATE TABLE "webhook_eventos" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "tipo" "TipoEventoWebhook" NOT NULL,
    "chave_dedup" TEXT NOT NULL,
    "wa_message_id" TEXT,
    "telefone" TEXT,
    "payload" JSONB NOT NULL,
    "recebido_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processado_em" TIMESTAMP(3),
    "erro" TEXT,

    CONSTRAINT "webhook_eventos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "webhook_eventos_chave_dedup_key" ON "webhook_eventos"("chave_dedup");

-- CreateIndex
CREATE INDEX "webhook_eventos_clinica_id_recebido_em_idx" ON "webhook_eventos"("clinica_id", "recebido_em");

-- CreateIndex
CREATE INDEX "webhook_eventos_clinica_id_tipo_processado_em_idx" ON "webhook_eventos"("clinica_id", "tipo", "processado_em");

-- CreateIndex
CREATE INDEX "webhook_eventos_wa_message_id_idx" ON "webhook_eventos"("wa_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "clinicas_meta_phone_number_id_key" ON "clinicas"("meta_phone_number_id");

-- AddForeignKey
ALTER TABLE "webhook_eventos" ADD CONSTRAINT "webhook_eventos_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

