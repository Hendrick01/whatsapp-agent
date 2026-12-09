import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { GerarQrDto } from './divulgacao.dto';
import { DadosDaDivulgacao, DivulgacaoService } from './divulgacao.service';

/** QR do numero e do canal (Lote 3). Material impresso e de quem cuida da clinica. */
@Controller('divulgacao')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
export class DivulgacaoController {
  constructor(private readonly divulgacao: DivulgacaoService) {}

  @Get()
  dados(@UsuarioAtual() autor: UsuarioAutenticado): Promise<DadosDaDivulgacao> {
    return this.divulgacao.dados(autor.clinicaId);
  }

  @Post('qr')
  @HttpCode(200)
  qr(@Body() dto: GerarQrDto): Promise<{ url: string; svg: string }> {
    return this.divulgacao.qr(dto.url);
  }
}
