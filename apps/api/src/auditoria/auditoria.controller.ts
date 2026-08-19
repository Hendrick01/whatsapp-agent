import { Controller, Get, Query } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAtual, Roles } from '../auth/decorators';
import { UsuarioAutenticado } from '../auth/auth.types';
import { ConsultaAuditoriaDto } from './auditoria.dto';
import { AuditoriaService } from './auditoria.service';

/**
 * Leitura da trilha (ETP15). So ADMIN: a auditoria mostra o que cada pessoa da
 * equipe fez, e transformar isso em painel de supervisao mudaria a natureza da
 * ferramenta — ela existe para responder a incidente e a pedido do titular.
 */
@Controller('auditoria')
@Roles(PapelUsuario.ADMIN)
export class AuditoriaController {
  constructor(private readonly auditoria: AuditoriaService) {}

  @Get()
  listar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Query() consulta: ConsultaAuditoriaDto,
  ) {
    return this.auditoria.listar(autor.clinicaId, {
      de: consulta.de ? new Date(consulta.de) : undefined,
      ate: consulta.ate ? new Date(consulta.ate) : undefined,
      usuarioId: consulta.usuarioId,
      recurso: consulta.recurso,
      recursoId: consulta.recursoId,
      apenasManutencao: consulta.apenasManutencao === 'true',
      limite: consulta.limite,
    });
  }
}
