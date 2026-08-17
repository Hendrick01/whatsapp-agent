-- CreateEnum
CREATE TYPE "StatusFunil" AS ENUM ('NOVO_LEAD', 'EM_ATENDIMENTO', 'ORCAMENTO', 'AGENDADO', 'CONCLUIDO', 'FALTOU', 'PERDIDO');

-- CreateEnum
CREATE TYPE "StatusConversa" AS ENUM ('AGUARDANDO', 'EM_ATENDIMENTO', 'BOT', 'ENCERRADA');

-- CreateEnum
CREATE TYPE "RemetenteMensagem" AS ENUM ('CLIENTE', 'BOT', 'ATENDENTE', 'SISTEMA');

-- CreateEnum
CREATE TYPE "TipoMensagem" AS ENUM ('TEXTO', 'IMAGEM', 'AUDIO', 'VIDEO', 'DOCUMENTO', 'STICKER', 'LOCALIZACAO', 'CONTATO', 'INTERATIVO', 'TEMPLATE', 'DESCONHECIDO');

-- CreateEnum
CREATE TYPE "StatusEntrega" AS ENUM ('PENDENTE', 'ENVIADA', 'ENTREGUE', 'LIDA', 'FALHOU');

-- CreateEnum
CREATE TYPE "StatusAgendamento" AS ENUM ('AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU', 'CANCELADO');

-- CreateEnum
CREATE TYPE "CanalCampanha" AS ENUM ('FACEBOOK', 'INSTAGRAM', 'GOOGLE', 'ORGANICO');

-- CreateEnum
CREATE TYPE "CategoriaTemplate" AS ENUM ('MARKETING', 'UTILITY', 'AUTHENTICATION');

-- CreateEnum
CREATE TYPE "StatusAprovacaoMeta" AS ENUM ('PENDENTE', 'APROVADO', 'REJEITADO', 'PAUSADO');

-- AlterTable
ALTER TABLE "usuarios" ADD COLUMN     "online" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "dentistas" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "especialidade" TEXT,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "usuario_id" UUID,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dentistas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campanhas" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "canal" "CanalCampanha" NOT NULL,
    "utm_source" TEXT,
    "utm_medium" TEXT,
    "utm_campaign" TEXT,
    "meta_anuncio_id" TEXT,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campanhas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clientes" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "nome" TEXT,
    "telefone" TEXT NOT NULL,
    "email" TEXT,
    "origem" TEXT NOT NULL DEFAULT 'Organico',
    "campanha_id" UUID,
    "tratamento" TEXT,
    "status_funil" "StatusFunil" NOT NULL DEFAULT 'NOVO_LEAD',
    "consentimento_em" TIMESTAMP(3),
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clientes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tags" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "cor" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cliente_tags" (
    "cliente_id" UUID NOT NULL,
    "tag_id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cliente_tags_pkey" PRIMARY KEY ("cliente_id","tag_id")
);

-- CreateTable
CREATE TABLE "conversas" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "cliente_id" UUID NOT NULL,
    "atendente_id" UUID,
    "status" "StatusConversa" NOT NULL DEFAULT 'BOT',
    "campanha_id" UUID,
    "referral" JSONB,
    "assumida_em" TIMESTAMP(3),
    "ultima_mensagem_em" TIMESTAMP(3),
    "ultima_mensagem_cliente_em" TIMESTAMP(3),
    "nao_lidas" INTEGER NOT NULL DEFAULT 0,
    "encerrada_em" TIMESTAMP(3),
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mensagens" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "conversa_id" UUID NOT NULL,
    "remetente" "RemetenteMensagem" NOT NULL,
    "usuario_id" UUID,
    "tipo" "TipoMensagem" NOT NULL DEFAULT 'TEXTO',
    "texto" TEXT,
    "arquivo_id" TEXT,
    "arquivo_url" TEXT,
    "arquivo_nome" TEXT,
    "arquivo_mime" TEXT,
    "wa_message_id" TEXT,
    "status_entrega" "StatusEntrega" NOT NULL DEFAULT 'PENDENTE',
    "erro" TEXT,
    "enviada_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mensagens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agendamentos" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "cliente_id" UUID NOT NULL,
    "dentista_id" UUID,
    "conversa_id" UUID,
    "inicio_em" TIMESTAMP(3) NOT NULL,
    "duracao_minutos" INTEGER NOT NULL DEFAULT 30,
    "status" "StatusAgendamento" NOT NULL DEFAULT 'AGENDADO',
    "procedimento" TEXT,
    "observacao" TEXT,
    "lembrete_enviado_em" TIMESTAMP(3),
    "followup_falta_em" TIMESTAMP(3),
    "criado_por_id" UUID,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agendamentos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "templates_mensagem" (
    "id" UUID NOT NULL,
    "clinica_id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "meta_template_name" TEXT,
    "categoria" "CategoriaTemplate" NOT NULL,
    "status_aprovacao_meta" "StatusAprovacaoMeta" NOT NULL DEFAULT 'PENDENTE',
    "idioma" TEXT NOT NULL DEFAULT 'pt_BR',
    "texto" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "templates_mensagem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "dentistas_usuario_id_key" ON "dentistas"("usuario_id");

-- CreateIndex
CREATE INDEX "dentistas_clinica_id_ativo_idx" ON "dentistas"("clinica_id", "ativo");

-- CreateIndex
CREATE INDEX "campanhas_clinica_id_meta_anuncio_id_idx" ON "campanhas"("clinica_id", "meta_anuncio_id");

-- CreateIndex
CREATE UNIQUE INDEX "campanhas_clinica_id_nome_key" ON "campanhas"("clinica_id", "nome");

-- CreateIndex
CREATE INDEX "clientes_clinica_id_status_funil_idx" ON "clientes"("clinica_id", "status_funil");

-- CreateIndex
CREATE INDEX "clientes_clinica_id_campanha_id_idx" ON "clientes"("clinica_id", "campanha_id");

-- CreateIndex
CREATE UNIQUE INDEX "clientes_clinica_id_telefone_key" ON "clientes"("clinica_id", "telefone");

-- CreateIndex
CREATE UNIQUE INDEX "tags_clinica_id_nome_key" ON "tags"("clinica_id", "nome");

-- CreateIndex
CREATE INDEX "cliente_tags_clinica_id_idx" ON "cliente_tags"("clinica_id");

-- CreateIndex
CREATE INDEX "cliente_tags_tag_id_idx" ON "cliente_tags"("tag_id");

-- CreateIndex
CREATE INDEX "conversas_clinica_id_status_ultima_mensagem_em_idx" ON "conversas"("clinica_id", "status", "ultima_mensagem_em");

-- CreateIndex
CREATE INDEX "conversas_clinica_id_atendente_id_idx" ON "conversas"("clinica_id", "atendente_id");

-- CreateIndex
CREATE INDEX "conversas_cliente_id_idx" ON "conversas"("cliente_id");

-- CreateIndex
CREATE UNIQUE INDEX "mensagens_wa_message_id_key" ON "mensagens"("wa_message_id");

-- CreateIndex
CREATE INDEX "mensagens_conversa_id_enviada_em_idx" ON "mensagens"("conversa_id", "enviada_em");

-- CreateIndex
CREATE INDEX "mensagens_clinica_id_enviada_em_idx" ON "mensagens"("clinica_id", "enviada_em");

-- CreateIndex
CREATE INDEX "agendamentos_clinica_id_inicio_em_idx" ON "agendamentos"("clinica_id", "inicio_em");

-- CreateIndex
CREATE INDEX "agendamentos_clinica_id_status_idx" ON "agendamentos"("clinica_id", "status");

-- CreateIndex
CREATE INDEX "agendamentos_cliente_id_idx" ON "agendamentos"("cliente_id");

-- CreateIndex
CREATE INDEX "agendamentos_dentista_id_inicio_em_idx" ON "agendamentos"("dentista_id", "inicio_em");

-- CreateIndex
CREATE UNIQUE INDEX "templates_mensagem_clinica_id_nome_key" ON "templates_mensagem"("clinica_id", "nome");

-- AddForeignKey
ALTER TABLE "dentistas" ADD CONSTRAINT "dentistas_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dentistas" ADD CONSTRAINT "dentistas_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campanhas" ADD CONSTRAINT "campanhas_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_campanha_id_fkey" FOREIGN KEY ("campanha_id") REFERENCES "campanhas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tags" ADD CONSTRAINT "tags_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cliente_tags" ADD CONSTRAINT "cliente_tags_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cliente_tags" ADD CONSTRAINT "cliente_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "tags"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cliente_tags" ADD CONSTRAINT "cliente_tags_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversas" ADD CONSTRAINT "conversas_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversas" ADD CONSTRAINT "conversas_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversas" ADD CONSTRAINT "conversas_atendente_id_fkey" FOREIGN KEY ("atendente_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversas" ADD CONSTRAINT "conversas_campanha_id_fkey" FOREIGN KEY ("campanha_id") REFERENCES "campanhas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mensagens" ADD CONSTRAINT "mensagens_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mensagens" ADD CONSTRAINT "mensagens_conversa_id_fkey" FOREIGN KEY ("conversa_id") REFERENCES "conversas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mensagens" ADD CONSTRAINT "mensagens_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamentos" ADD CONSTRAINT "agendamentos_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamentos" ADD CONSTRAINT "agendamentos_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamentos" ADD CONSTRAINT "agendamentos_dentista_id_fkey" FOREIGN KEY ("dentista_id") REFERENCES "dentistas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamentos" ADD CONSTRAINT "agendamentos_conversa_id_fkey" FOREIGN KEY ("conversa_id") REFERENCES "conversas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamentos" ADD CONSTRAINT "agendamentos_criado_por_id_fkey" FOREIGN KEY ("criado_por_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "templates_mensagem" ADD CONSTRAINT "templates_mensagem_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
