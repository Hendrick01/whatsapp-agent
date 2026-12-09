import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { GerarQrDto } from './divulgacao.dto';
import { DadosDaDivulgacao, DivulgacaoService } from './divulgacao.service';

/** QR do numero e do canal (Lote 3). Material impresso e de quem cuida da clinica. */
@Controller('divulgacao')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
export class DivulgacaoController {
  constructor(private readonly divulgacao: DivulgacaoService) {}

  @Get()
  dados(): Promise<DadosDaDivulgacao> {
    return this.divulgacao.dados();
  }

  @Post('qr')
  @HttpCode(200)
  qr(@Body() dto: GerarQrDto): Promise<{ url: string; svg: string }> {
    return this.divulgacao.qr(dto.url);
  }
}
