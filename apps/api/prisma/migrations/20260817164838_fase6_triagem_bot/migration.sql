-- CreateEnum
CREATE TYPE "EtapaBot" AS ENUM ('NAO_INICIADA', 'AGUARDANDO_NOME', 'AGUARDANDO_IDADE', 'AGUARDANDO_TRATAMENTO', 'CONCLUIDA', 'ENCERRADA_FORA_DE_HORARIO');

-- AlterTable
ALTER TABLE "clientes" ADD COLUMN     "idade" INTEGER;

-- AlterTable
ALTER TABLE "clinicas" ADD COLUMN     "fuso_horario" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
ADD COLUMN     "horario_atendimento" JSONB;

-- AlterTable
ALTER TABLE "conversas" ADD COLUMN     "etapa_bot" "EtapaBot" NOT NULL DEFAULT 'NAO_INICIADA',
ADD COLUMN     "tentativas_bot" INTEGER NOT NULL DEFAULT 0;

