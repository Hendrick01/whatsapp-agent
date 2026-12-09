-- CreateEnum
CREATE TYPE "OrigemDoConhecimento" AS ENUM ('MANUAL', 'CORRECAO', 'FATO_ANTIGO');

-- AlterTable
ALTER TABLE "conhecimentos" ADD COLUMN     "origem" "OrigemDoConhecimento" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "sugestao_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "conhecimentos_sugestao_id_key" ON "conhecimentos"("sugestao_id");

-- AddForeignKey
ALTER TABLE "conhecimentos" ADD CONSTRAINT "conhecimentos_sugestao_id_fkey" FOREIGN KEY ("sugestao_id") REFERENCES "sugestoes_do_assistente"("id") ON DELETE SET NULL ON UPDATE CASCADE;

