-- CreateTable
CREATE TABLE "respostas_rapidas" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "atalho" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "respostas_rapidas_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "respostas_rapidas_clinica_id_atalho_key" ON "respostas_rapidas"("clinica_id", "atalho");

-- AddForeignKey
ALTER TABLE "respostas_rapidas" ADD CONSTRAINT "respostas_rapidas_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
