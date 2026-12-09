-- CreateTable
CREATE TABLE "roteiro_versoes" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "numero" INTEGER NOT NULL,
    "conteudo" JSONB NOT NULL,
    "restaurada_de" INTEGER,
    "autor_id" UUID,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "roteiro_versoes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "roteiro_versoes_clinica_id_numero_key" ON "roteiro_versoes"("clinica_id", "numero");

-- AddForeignKey
ALTER TABLE "roteiro_versoes" ADD CONSTRAINT "roteiro_versoes_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
