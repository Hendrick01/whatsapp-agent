import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { Auditar } from '../auditoria/auditoria.decorators';
import { UsuarioAutenticado } from '../auth/auth.types';
import { UsuarioAtual } from '../auth/decorators';
import {
  TAMANHO_MAXIMO_DA_PLANILHA,
  textoDaPlanilha,
} from '../importacao/arquivo';
import {
  ImportacaoDaEmpresa,
  ImportacaoDesfeita,
  ImportacaoService,
  ResultadoDaImportacao,
} from '../importacao/importacao.service';
import { ItemDaConferencia } from '../whatsapp/conferencia-meta';
import { OperadorGuard } from './operador.guard';
import { planilhaDoUso } from './planilha-do-uso';
import {
  ImportacaoDto,
  LadoALadoDto,
  NovaEmpresaDto,
  SituacaoDaEmpresaDto,
  TetoDaEmpresaDto,
  UsoDoMesDto,
  WhatsappDaEmpresaDto,
} from './plataforma.dto';
import {
  EmpresaCriada,
  EmpresaDaPlataforma,
  PlataformaService,
} from './plataforma.service';
import { UsoDaPlataformaService, UsoDoMes } from './uso.service';
import { WhatsappDaEmpresaService } from './whatsapp-da-empresa.service';

/**
 * Area Plataforma (Lote 8). Sem `@Roles`: o papel e de dentro da empresa, e
 * aqui quem decide e a marca de operador. Leitura tambem entra na trilha,
 * porque a lista mostra todas as empresas.
 */
@Controller('plataforma')
@UseGuards(OperadorGuard)
@Auditar({ incluirLeitura: true, recurso: 'plataforma' })
export class PlataformaController {
  constructor(
    private readonly plataforma: PlataformaService,
    private readonly whatsapp: WhatsappDaEmpresaService,
    private readonly uso: UsoDaPlataformaService,
    private readonly importacao: ImportacaoService,
  ) {}

  /** Uso e custo de todas as empresas no mes (Lote 9). */
  @Get('uso')
  usoDoMes(@Query() dto: UsoDoMesDto): Promise<UsoDoMes> {
    return this.uso.doMes(dto.mes);
  }

  /**
   * O mesmo uso em planilha (CSV para o Excel em portugues), para cobrar. A
   * baixa entra na trilha como qualquer leitura da Plataforma.
   */
  @Get('uso/planilha')
  async planilhaDoMes(@Query() dto: UsoDoMesDto): Promise<StreamableFile> {
    const uso = await this.uso.doMes(dto.mes);

    return new StreamableFile(Buffer.from(planilhaDoUso(uso), 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="uso-e-custo-${uso.mes}.csv"`,
    });
  }

  @Get('empresas')
  listar(): Promise<EmpresaDaPlataforma[]> {
    return this.plataforma.listar();
  }

  @Post('empresas')
  criar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: NovaEmpresaDto,
  ): Promise<EmpresaCriada> {
    return this.plataforma.criar(autor, dto);
  }

  @Patch('empresas/:id/situacao')
  alterarSituacao(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SituacaoDaEmpresaDto,
  ): Promise<EmpresaDaPlataforma> {
    return this.plataforma.alterarSituacao(autor, id, dto.ativa);
  }

  @Put('empresas/:id/teto')
  definirTeto(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TetoDaEmpresaDto,
  ): Promise<EmpresaDaPlataforma> {
    return this.plataforma.definirTeto(autor, id, dto.teto);
  }

  @Put('empresas/:id/whatsapp')
  ligarWhatsapp(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: WhatsappDaEmpresaDto,
  ): Promise<EmpresaDaPlataforma> {
    return this.whatsapp.ligar(autor, id, dto);
  }

  /** Lado a lado com a plataforma anterior no mesmo numero (Lote 10). */
  @Put('empresas/:id/lado-a-lado')
  definirLadoALado(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LadoALadoDto,
  ): Promise<EmpresaDaPlataforma> {
    return this.plataforma.definirLadoALado(autor, id, dto.ligado);
  }

  /** Importacoes de outra plataforma da empresa (Lote 10). */
  @Get('empresas/:id/importacoes')
  importacoes(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ImportacaoDaEmpresa[]> {
    return this.importacao.listar(id);
  }

  /**
   * Recebe as planilhas (uma ou as duas) e simula, ou grava com
   * `simular=false`. A trilha da requisicao guarda so os nomes dos campos; o
   * servico registra os numeros da importacao gravada.
   */
  @Post('empresas/:id/importacoes')
  @HttpCode(200)
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'clientes', maxCount: 1 },
        { name: 'historico', maxCount: 1 },
      ],
      { limits: { fileSize: TAMANHO_MAXIMO_DA_PLANILHA, files: 2, fields: 2 } },
    ),
  )
  importar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFiles()
    arquivos: { clientes?: { buffer: Buffer }[]; historico?: { buffer: Buffer }[] },
    @Body() dto: ImportacaoDto,
  ): Promise<ResultadoDaImportacao> {
    return this.importacao.importar(
      id,
      {
        clientes: textoDaPlanilha(arquivos?.clientes?.[0]?.buffer, 'clientes'),
        historico: textoDaPlanilha(arquivos?.historico?.[0]?.buffer, 'historico'),
      },
      {
        simular: dto.simular !== 'false',
        origem: dto.origem,
        autor: { id: autor.id, email: autor.email, papel: autor.papel },
      },
    );
  }

  @Post('empresas/:id/importacoes/:importacaoId/desfazer')
  @HttpCode(200)
  desfazerImportacao(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('importacaoId', ParseUUIDPipe) importacaoId: string,
  ): Promise<ImportacaoDesfeita> {
    return this.importacao.desfazer(id, importacaoId, {
      id: autor.id,
      email: autor.email,
      papel: autor.papel,
    });
  }

  @Post('empresas/:id/whatsapp/conferir')
  @HttpCode(200)
  conferirWhatsapp(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ItemDaConferencia[]> {
    return this.whatsapp.conferir(id);
  }
}
