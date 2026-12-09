-- AlterTable
ALTER TABLE "clientes" ADD COLUMN     "consentimento_versao" INTEGER;


-- O texto do consentimento nao mudou da Fase 14 ate aqui: todo aceite que ja
-- existe foi da versao 1.
UPDATE "clientes" SET "consentimento_versao" = 1 WHERE "consentimento_em" IS NOT NULL;
