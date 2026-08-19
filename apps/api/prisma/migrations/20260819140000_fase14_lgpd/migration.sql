-- AlterEnum
ALTER TYPE "EtapaBot" ADD VALUE 'AGUARDANDO_CONSENTIMENTO';

-- AlterTable
ALTER TABLE "clientes" ADD COLUMN     "anonimizado_em" TIMESTAMP(3),
ADD COLUMN     "consentimento_recusado_em" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "usuarios" ADD COLUMN     "totp_ativado_em" TIMESTAMP(3),
ADD COLUMN     "totp_segredo" TEXT;

-- CreateTable
CREATE TABLE "codigos_recuperacao" (
    "id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "codigo_hash" TEXT NOT NULL,
    "usado_em" TIMESTAMP(3),
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "codigos_recuperacao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "logs_auditoria" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "usuario_id" UUID,
    "usuario_email" TEXT,
    "usuario_papel" "PapelUsuario",
    "acao" TEXT NOT NULL,
    "recurso" TEXT NOT NULL,
    "recurso_id" TEXT,
    "status_http" INTEGER NOT NULL,
    "manutencao" BOOLEAN NOT NULL DEFAULT false,
    "detalhes" JSONB,
    "ip" TEXT,
    "user_agent" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "logs_auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acessos_manutencao" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "motivo" TEXT NOT NULL,
    "expira_em" TIMESTAMP(3) NOT NULL,
    "encerrado_em" TIMESTAMP(3),
    "concedido_por_id" UUID,
    "concedido_por_email" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "acessos_manutencao_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "codigos_recuperacao_codigo_hash_key" ON "codigos_recuperacao"("codigo_hash");

-- CreateIndex
CREATE INDEX "codigos_recuperacao_usuario_id_idx" ON "codigos_recuperacao"("usuario_id");

-- CreateIndex
CREATE INDEX "logs_auditoria_clinica_id_criado_em_idx" ON "logs_auditoria"("clinica_id", "criado_em");

-- CreateIndex
CREATE INDEX "logs_auditoria_clinica_id_recurso_recurso_id_idx" ON "logs_auditoria"("clinica_id", "recurso", "recurso_id");

-- CreateIndex
CREATE UNIQUE INDEX "acessos_manutencao_usuario_id_key" ON "acessos_manutencao"("usuario_id");

-- CreateIndex
CREATE INDEX "acessos_manutencao_clinica_id_expira_em_idx" ON "acessos_manutencao"("clinica_id", "expira_em");

-- AddForeignKey
ALTER TABLE "codigos_recuperacao" ADD CONSTRAINT "codigos_recuperacao_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "logs_auditoria" ADD CONSTRAINT "logs_auditoria_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "logs_auditoria" ADD CONSTRAINT "logs_auditoria_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "acessos_manutencao" ADD CONSTRAINT "acessos_manutencao_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "acessos_manutencao" ADD CONSTRAINT "acessos_manutencao_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

