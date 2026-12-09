import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { UsuarioAutenticado } from '../auth/auth.types';
import { DoisFatoresService } from '../auth/dois-fatores.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Porta da area Plataforma (Lote 8): so o operador passa.
 *
 * A marca e lida do banco a cada requisicao, e nao do token: tirar alguem do
 * papel com `npm run operador -- <email> --remover` vale na hora, sem esperar o token
 * da sessao vencer. E a area e rara o bastante para o custo de uma consulta.
 *
 * O operador mexe em todas as empresas, entao o segundo fator e exigido dele
 * sempre que o ambiente exige 2FA da gestao, qualquer que seja o papel dele na
 * propria empresa. Conta de manutencao nunca entra: ela e de uma empresa so.
 */
@Injectable()
export class OperadorGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly doisFatores: DoisFatoresService,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const usuario = contexto
      .switchToHttp()
      .getRequest<{ usuario?: UsuarioAutenticado }>().usuario;

    if (!usuario || usuario.manutencao) {
      throw new ForbiddenException('Área só do operador da plataforma');
    }

    const registro = await this.prisma.usuario.findUnique({
      where: { id: usuario.id },
      select: { operador: true, ativo: true, totpAtivadoEm: true },
    });

    if (!registro?.operador || !registro.ativo) {
      throw new ForbiddenException('Área só do operador da plataforma');
    }

    if (this.doisFatores.exigidoParaGestao && registro.totpAtivadoEm === null) {
      throw new ForbiddenException(
        'Ative a verificação em duas etapas para usar a plataforma',
      );
    }

    return true;
  }
}
