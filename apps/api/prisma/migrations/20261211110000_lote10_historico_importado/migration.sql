-- Lote 10: historico de conversas trazido de outra plataforma.

-- CreateTable
CREATE TABLE "mensagens_importadas" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "cliente_id" UUID NOT NULL,
    "importacao_id" UUID NOT NULL,
    "do_cliente" BOOLEAN NOT NULL,
    "autor" TEXT,
    "texto" TEXT NOT NULL,
    "enviada_em" TIMESTAMP(3) NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mensagens_importadas_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mensagens_importadas_cliente_id_enviada_em_idx" ON "mensagens_importadas"("cliente_id", "enviada_em");

-- CreateIndex
CREATE INDEX "mensagens_importadas_importacao_id_idx" ON "mensagens_importadas"("importacao_id");

-- CreateIndex
CREATE INDEX "mensagens_importadas_clinica_id_idx" ON "mensagens_importadas"("clinica_id");

-- AddForeignKey
ALTER TABLE "mensagens_importadas" ADD CONSTRAINT "mensagens_importadas_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mensagens_importadas" ADD CONSTRAINT "mensagens_importadas_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mensagens_importadas" ADD CONSTRAINT "mensagens_importadas_importacao_id_fkey" FOREIGN KEY ("importacao_id") REFERENCES "importacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
