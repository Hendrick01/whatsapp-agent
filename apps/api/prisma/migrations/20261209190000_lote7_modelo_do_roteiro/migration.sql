-- CreateEnum
CREATE TYPE "ModeloDoRoteiro" AS ENUM ('GERAL', 'ODONTOLOGIA');

-- AlterTable
ALTER TABLE "clinicas" ADD COLUMN     "modelo_do_roteiro" "ModeloDoRoteiro" NOT NULL DEFAULT 'GERAL';


-- Quem ja usava o produto quando ele era so de clinica odontologica fica com
-- aquele roteiro padrao (servicos de dentista); so empresa nova comeca no geral.
UPDATE "clinicas" SET "modelo_do_roteiro" = 'ODONTOLOGIA';
