-- AlterTable
ALTER TABLE "conversas" ADD COLUMN     "atendente_sugerido_id" UUID,
ADD COLUMN     "sugerido_em" TIMESTAMP(3),
ADD COLUMN     "ultima_resposta_atendente_em" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "conversas_status_assumida_em_idx" ON "conversas"("status", "assumida_em");

-- AddForeignKey
ALTER TABLE "conversas" ADD CONSTRAINT "conversas_atendente_sugerido_id_fkey" FOREIGN KEY ("atendente_sugerido_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

