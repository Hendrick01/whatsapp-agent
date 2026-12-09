-- AlterTable
ALTER TABLE "conversas" ADD COLUMN     "unidade_id" UUID;

-- AlterTable
ALTER TABLE "usuarios" ADD COLUMN     "unidade_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- CreateTable
CREATE TABLE "unidades" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "endereco" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "unidades_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "unidades_clinica_id_ativa_idx" ON "unidades"("clinica_id", "ativa");

-- CreateIndex
CREATE UNIQUE INDEX "unidades_clinica_id_codigo_key" ON "unidades"("clinica_id", "codigo");

-- CreateIndex
CREATE UNIQUE INDEX "unidades_clinica_id_nome_key" ON "unidades"("clinica_id", "nome");

-- CreateIndex
CREATE INDEX "conversas_clinica_id_unidade_id_idx" ON "conversas"("clinica_id", "unidade_id");

-- AddForeignKey
ALTER TABLE "unidades" ADD CONSTRAINT "unidades_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversas" ADD CONSTRAINT "conversas_unidade_id_fkey" FOREIGN KEY ("unidade_id") REFERENCES "unidades"("id") ON DELETE SET NULL ON UPDATE CASCADE;
