-- Lote 8: token da Cloud API de cada empresa, cifrado pela aplicacao.
ALTER TABLE "clinicas" ADD COLUMN "meta_access_token" TEXT;
