import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Auditar } from '../auditoria/auditoria.decorators';
import { UsuarioAutenticado } from '../auth/auth.types';
import { UsuarioAtual } from '../auth/decorators';
import { OperadorGuard } from './operador.guard';
import { NovaEmpresaDto } from './plataforma.dto';
import {
  EmpresaCriada,
  EmpresaDaPlataforma,
  PlataformaService,
} from './plataforma.service';

/**
 * Area Plataforma (Lote 8). Sem `@Roles`: o papel e de dentro da empresa, e
 * aqui quem decide e a marca de operador. Leitura tambem entra na trilha,
 * porque a lista mostra todas as empresas.
 */
@Controller('plataforma')
@UseGuards(OperadorGuard)
@Auditar({ incluirLeitura: true, recurso: 'plataforma' })
export class PlataformaController {
  constructor(private readonly plataforma: PlataformaService) {}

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
}
