-- DropIndex
DROP INDEX "campanhas_clinica_id_meta_anuncio_id_idx";

-- CreateIndex
CREATE UNIQUE INDEX "campanhas_clinica_id_meta_anuncio_id_key" ON "campanhas"("clinica_id", "meta_anuncio_id");

