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
  Query,
  StreamableFile,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import { PapelUsuario } from '@prisma/client';
import { Auditar } from '../auditoria/auditoria.decorators';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import {
  BuscarTitularDto,
  ConcederManutencaoDto,
  EsquecerClienteDto,
  ExportarDadosDto,
} from './lgpd.dto';
import { LgpdService } from './lgpd.service';
import { ManutencaoService } from './manutencao.service';
import { TitularService } from './titular.service';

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
    private readonly titular: TitularService,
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

  /** Acha o titular de um pedido pelo telefone ou pelo nome (Lote 11). */
  @Get('clientes')
  buscarTitular(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Query() dto: BuscarTitularDto,
  ) {
    return this.titular.buscar(autor.clinicaId, dto.busca);
  }

  /**
   * Copia dos dados a pedido do titular (Lote 11): .zip com a declaracao, o
   * dados.json e os arquivos. POST porque leva o motivo, que vai a auditoria.
   * Cadastro anonimizado e 409: nao ha mais dado pessoal para entregar.
   */
  @Post('clientes/:id/exportacao')
  @HttpCode(HttpStatus.OK)
  async exportar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ExportarDadosDto,
  ): Promise<StreamableFile> {
    const { nome, partes } = await this.titular.pacote(
      autor.clinicaId,
      id,
      autor,
      dto.motivo,
    );

    return new StreamableFile(Readable.from(partes), {
      type: 'application/zip',
      disposition: `attachment; filename="${nome}"`,
    });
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
