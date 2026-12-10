import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import {
  AtualizarClienteDto,
  EnviarTemplateDto,
  ListarConversasDto,
  ListarMensagensDto,
  ResponderComMidiaDto,
  ResponderDto,
} from './conversas.dto';
import {
  ArquivoDoUpload,
  TAMANHO_MAXIMO_DO_ENVIO,
} from '../midia/envio-de-midia';
import {
  AntesDaTroca,
  ConversasService,
  DetalheDaConversa,
  MensagemDoPainel,
  ResumoDeConversa,
} from './conversas.service';

/**
 * Painel de conversas (ETP6). As tres colunas do layout batem com as tres
 * leituras: lista, historico e dados do cliente.
 */
@Controller('conversas')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
export class ConversasController {
  constructor(private readonly conversas: ConversasService) {}

  @Get()
  listar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Query() filtros: ListarConversasDto,
  ): Promise<ResumoDeConversa[]> {
    return this.conversas.listar(autor, {
      apenasMinhas: filtros.apenasMinhas === 'true',
      incluirEncerradas: filtros.incluirEncerradas === 'true',
      busca: filtros.busca,
    });
  }

  @Get(':id')
  detalhar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DetalheDaConversa> {
    return this.conversas.detalhar(autor, id);
  }

  /** Historico de outra plataforma, trazido pela importacao (Lote 10). */
  @Get(':id/antes-da-troca')
  antesDaTroca(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AntesDaTroca> {
    return this.conversas.antesDaTroca(autor, id);
  }

  @Get(':id/mensagens')
  mensagens(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() filtros: ListarMensagensDto,
  ): Promise<MensagemDoPainel[]> {
    return this.conversas.mensagens(autor, id, {
      antesDe: filtros.antesDe ? new Date(filtros.antesDe) : undefined,
      limite: filtros.limite,
    });
  }

  @Post(':id/mensagens')
  responder(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResponderDto,
  ): Promise<{ mensagemId: string; waMessageId: string }> {
    return this.conversas.responder(autor, id, dto.texto, dto.sugestaoId);
  }

  /**
   * Foto, audio, video ou documento do atendente (Lote 2). Multipart com o
   * arquivo em `arquivo` e a legenda opcional em `legenda`. O arquivo fica em
   * memoria (o teto e de 16 MB) e sobe para a Meta, nunca para um link publico.
   */
  @Post(':id/midia')
  @UseInterceptors(
    FileInterceptor('arquivo', {
      limits: { fileSize: TAMANHO_MAXIMO_DO_ENVIO, files: 1, fields: 2 },
    }),
  )
  responderComMidia(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() arquivo: ArquivoDoUpload | undefined,
    @Body() dto: ResponderComMidiaDto,
  ): Promise<{ mensagemId: string; waMessageId: string }> {
    return this.conversas.responderComMidia(autor, id, arquivo, dto.legenda);
  }

  /**
   * Envio de template (ETP2). E a unica forma de falar com quem esta fora da
   * janela de 24h — ate a Fase 14.5 o painel avisava disso sem oferecer saida.
   */
  @Post(':id/template')
  enviarTemplate(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EnviarTemplateDto,
  ): Promise<{ mensagemId: string; waMessageId: string; texto: string }> {
    return this.conversas.enviarTemplate(
      autor,
      id,
      dto.templateId,
      dto.parametros,
    );
  }

  @Post(':id/lida')
  marcarComoLida(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ naoLidas: number }> {
    return this.conversas.marcarComoLida(autor, id);
  }

  @Patch(':id/cliente')
  atualizarCliente(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AtualizarClienteDto,
  ): Promise<DetalheDaConversa> {
    return this.conversas.atualizarCliente(autor, id, dto);
  }
}
