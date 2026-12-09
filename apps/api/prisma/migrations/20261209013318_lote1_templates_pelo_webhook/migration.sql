-- AlterEnum
ALTER TYPE "StatusAprovacaoMeta" ADD VALUE 'DESATIVADO';

-- AlterEnum
ALTER TYPE "TipoEventoWebhook" ADD VALUE 'TEMPLATE';

-- AlterTable
ALTER TABLE "templates_mensagem" ADD COLUMN     "meta_atualizado_em" TIMESTAMP(3),
ADD COLUMN     "meta_motivo" TEXT;
