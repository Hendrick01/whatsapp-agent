-- CreateEnum
CREATE TYPE "TipoDeConhecimento" AS ENUM ('PRODUTO', 'SERVICO', 'PERGUNTA', 'POLITICA', 'OUTRO');

-- CreateTable
CREATE TABLE "conhecimentos" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "tipo" "TipoDeConhecimento" NOT NULL,
    "titulo" TEXT NOT NULL,
    "conteudo" TEXT NOT NULL,
    "palavras_chave" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conhecimentos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "conhecimentos_clinica_id_ativo_idx" ON "conhecimentos"("clinica_id", "ativo");

-- AddForeignKey
ALTER TABLE "conhecimentos" ADD CONSTRAINT "conhecimentos_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
