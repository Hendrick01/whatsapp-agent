-- Lote 10: importacao de quem vem de outra plataforma.

-- CreateTable
CREATE TABLE "importacoes" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "origem" TEXT NOT NULL,
    "autor_email" TEXT,
    "resumo" JSONB NOT NULL,
    "completados" JSONB NOT NULL DEFAULT '[]',
    "etiquetas_criadas" UUID[] DEFAULT ARRAY[]::UUID[],
    "concluida_em" TIMESTAMP(3) NOT NULL,
    "desfeita_em" TIMESTAMP(3),
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "importacoes_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "clientes" ADD COLUMN     "importacao_id" UUID,
ADD COLUMN     "contato_anterior_em" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "importacoes_clinica_id_criado_em_idx" ON "importacoes"("clinica_id", "criado_em");

-- CreateIndex
CREATE INDEX "clientes_importacao_id_idx" ON "clientes"("importacao_id");

-- AddForeignKey
ALTER TABLE "importacoes" ADD CONSTRAINT "importacoes_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_importacao_id_fkey" FOREIGN KEY ("importacao_id") REFERENCES "importacoes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
