-- CreateEnum
CREATE TYPE "MotivoPerda" AS ENUM ('PRECO', 'PAGAMENTO', 'OUTRA_CLINICA', 'PAROU_DE_RESPONDER', 'DESISTIU', 'OUTRO');

-- AlterTable
ALTER TABLE "clientes" ADD COLUMN     "motivo_perda" "MotivoPerda",
ADD COLUMN     "perdido_em" TIMESTAMP(3),
ADD COLUMN     "retomar_em" DATE,
ADD COLUMN     "retomar_lembrado_em" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "clientes_status_funil_retomar_em_idx" ON "clientes"("status_funil", "retomar_em");
