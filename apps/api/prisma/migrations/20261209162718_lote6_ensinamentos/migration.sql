-- CreateTable
CREATE TABLE "ensinamentos" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "texto" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ensinamentos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ensinamentos_clinica_id_ativo_idx" ON "ensinamentos"("clinica_id", "ativo");

-- AddForeignKey
ALTER TABLE "ensinamentos" ADD CONSTRAINT "ensinamentos_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
