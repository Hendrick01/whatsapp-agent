import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import type { Response } from 'express';
import { createReadStream } from 'node:fs';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { UnidadesService } from '../unidades/unidades.service';
import { MidiaService } from './midia.service';

/**
 * Entrega da midia recebida (Fase 15).
 *
 * Passa pela API, e nao pelo Nginx direto, porque cada arquivo e prontuario: so
 * sai para quem tem sessao e so da clinica do token. Servir do disco pelo Nginx
 * seria mais rapido e daria um link que funciona para qualquer um que o tenha.
 *
 * Dentista fica de fora, como no resto do atendimento (ETP6).
 */
@Controller('mensagens')
export class MidiaController {
  constructor(
    private readonly midia: MidiaService,
    private readonly unidades: UnidadesService,
  ) {}

  @Get(':id/arquivo')
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
  async baixar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) resposta: Response,
  ): Promise<StreamableFile> {
    const arquivo = await this.midia.abrir(
      usuario.clinicaId,
      id,
      // Arquivo de conversa de outra unidade da o mesmo 404 (Lote 5).
      await this.unidades.filtroDeConversas(usuario),
    );

    resposta.set({
      'Content-Type': arquivo.mime,
      // `inline`: o painel mostra imagem e audio na conversa. O navegador so
      // decide renderizar o que o Content-Type disser, e o `nosniff` do Nginx
      // impede que ele adivinhe outra coisa.
      'Content-Disposition': `inline; filename="${arquivo.nome}"`,
      // Prontuario nao fica em cache compartilhado.
      'Cache-Control': 'private, max-age=300',
    });

    return new StreamableFile(createReadStream(arquivo.caminho));
  }
}
