import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { Auditar } from '../auditoria/auditoria.decorators';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { ConcederManutencaoDto, EsquecerClienteDto } from './lgpd.dto';
import { LgpdService } from './lgpd.service';
import { ManutencaoService } from './manutencao.service';

/**
 * Painel de LGPD (ETP15). Tudo aqui e de ADMIN: apagar cadastro de paciente e
 * abrir acesso de suporte sao as duas acoes mais sensiveis do sistema, e nenhuma
 * delas pertence a rotina de atendimento.
 */
@Controller('lgpd')
@Roles(PapelUsuario.ADMIN)
@Auditar({ recurso: 'lgpd', incluirLeitura: true })
export class LgpdController {
  constructor(
    private readonly lgpd: LgpdService,
    private readonly manutencao: ManutencaoService,
  ) {}

  @Get()
  situacao(@UsuarioAtual() autor: UsuarioAutenticado) {
    return this.lgpd.situacao(autor.clinicaId);
  }

  /** Dispara a varredura na hora, sem esperar o job periodico. */
  @Post('executar')
  @HttpCode(HttpStatus.OK)
  executar() {
    return this.lgpd.executarRetencao();
  }

  /** Direito ao esquecimento (ETP15): anonimiza o cadastro do paciente. */
  @Delete('clientes/:id')
  @HttpCode(HttpStatus.OK)
  esquecer(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EsquecerClienteDto,
  ) {
    return this.lgpd.esquecerCliente(autor.clinicaId, id, autor, dto.motivo);
  }

  @Get('manutencao')
  listarManutencao(@UsuarioAtual() autor: UsuarioAutenticado) {
    return this.manutencao.listar(autor.clinicaId);
  }

  @Post('manutencao')
  conceder(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: ConcederManutencaoDto,
  ) {
    return this.manutencao.conceder(autor, dto);
  }

  @Delete('manutencao/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  encerrarManutencao(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.manutencao.encerrar(autor, id);
  }
}
