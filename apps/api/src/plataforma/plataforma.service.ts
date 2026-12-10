import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  ModeloDoRoteiro,
  PapelUsuario,
  Prisma,
} from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { HORARIO_PADRAO } from '../atendimento/horario';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { UsuarioAutenticado } from '../auth/auth.types';
import { gerarHashSenha } from '../auth/senha';
import { emReais } from '../metricas/custo-meta';
import { PrismaService } from '../prisma/prisma.service';
import { semearPadroesDaEmpresa, slugificar } from './padroes-da-empresa';

/** Uma empresa como o operador a ve na lista. */
export interface EmpresaDaPlataforma {
  id: string;
  nome: string;
  slug: string;
  ativa: boolean;
  modeloDoRoteiro: ModeloDoRoteiro;
  criadoEm: Date;
  usuariosAtivos: number;
  whatsapp: {
    phoneNumberId: string | null;
    wabaId: string | null;
    /** Se a empresa tem token proprio; o valor nunca sai da API. */
    tokenProprio: boolean;
  };
  /**
   * Teto do custo da Meta no mes so desta empresa (Lote 9). Nulo = vale o
   * `META_ALERTA_CUSTO_MES`; 0 = sem aviso.
   */
  tetoCustoMetaMes: number | null;
  /**
   * Lado a lado com a plataforma anterior desde quando (Lote 10). Enquanto
   * preenchido, so a equipe envia; nulo = atende sozinha.
   */
  ladoALadoDesde: Date | null;
}

export interface NovaEmpresa {
  nome: string;
  slug?: string;
  modeloDoRoteiro?: ModeloDoRoteiro;
  adminNome: string;
  adminEmail: string;
}

export interface EmpresaCriada {
  empresa: EmpresaDaPlataforma;
  admin: {
    nome: string;
    email: string;
    /** Mostrada uma unica vez; o admin troca no primeiro acesso. */
    senhaProvisoria: string;
  };
}

const SELECAO = {
  id: true,
  nome: true,
  slug: true,
  ativa: true,
  modeloDoRoteiro: true,
  criadoEm: true,
  metaPhoneNumberId: true,
  metaWabaId: true,
  // Lido so para saber se existe: chega cifrado pelo cliente cru e nao sai daqui.
  metaAccessToken: true,
  tetoCustoMetaMes: true,
  ladoALadoDesde: true,
  _count: { select: { usuarios: { where: { ativo: true } } } },
} satisfies Prisma.ClinicaSelect;

type LinhaDaEmpresa = Prisma.ClinicaGetPayload<{ select: typeof SELECAO }>;

function paraEmpresa(linha: LinhaDaEmpresa): EmpresaDaPlataforma {
  return {
    id: linha.id,
    nome: linha.nome,
    slug: linha.slug,
    ativa: linha.ativa,
    modeloDoRoteiro: linha.modeloDoRoteiro,
    criadoEm: linha.criadoEm,
    usuariosAtivos: linha._count.usuarios,
    whatsapp: {
      phoneNumberId: linha.metaPhoneNumberId,
      wabaId: linha.metaWabaId,
      tokenProprio: Boolean(linha.metaAccessToken),
    },
    tetoCustoMetaMes: emReais(linha.tetoCustoMetaMes),
    ladoALadoDesde: linha.ladoALadoDesde,
  };
}

/**
 * Area Plataforma (Lote 8): o que fica acima de qualquer empresa.
 *
 * Usa o cliente cru do Prisma, sem escopo de empresa, porque olhar todas e o
 * proposito da area — e por isso ela so abre para o operador (OperadorGuard).
 * Cada acao que toca uma empresa entra tambem na trilha de auditoria dela,
 * alem da do operador: o admin da empresa ve quem a criou ou mexeu nela.
 */
@Injectable()
export class PlataformaService {
  private readonly logger = new Logger(PlataformaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async listar(): Promise<EmpresaDaPlataforma[]> {
    const linhas = await this.prisma.clinica.findMany({
      orderBy: { criadoEm: 'asc' },
      select: SELECAO,
    });

    return linhas.map(paraEmpresa);
  }

  async obter(id: string): Promise<EmpresaDaPlataforma> {
    const linha = await this.prisma.clinica.findUnique({
      where: { id },
      select: SELECAO,
    });

    if (!linha) {
      throw new NotFoundException('Empresa não encontrada');
    }

    return paraEmpresa(linha);
  }

  /**
   * Empresa nova ja com o primeiro admin. A senha e provisoria e aparece uma
   * vez so: o operador a repassa e o admin e obrigado a troca-la no primeiro
   * acesso (`deveTrocarSenha`), como no reset de senha.
   */
  async criar(
    autor: UsuarioAutenticado,
    dados: NovaEmpresa,
  ): Promise<EmpresaCriada> {
    const nome = dados.nome.trim();
    const slug = slugificar(dados.slug?.trim() || nome);
    const adminNome = dados.adminNome.trim();
    const adminEmail = dados.adminEmail.toLowerCase().trim();

    if (!slug) {
      throw new BadRequestException(
        'O nome precisa ter letras ou números para virar o endereço da empresa',
      );
    }

    const [slugEmUso, emailEmUso] = await Promise.all([
      this.prisma.clinica.findUnique({ where: { slug }, select: { id: true } }),
      this.prisma.usuario.findUnique({
        where: { email: adminEmail },
        select: { id: true },
      }),
    ]);

    if (slugEmUso) {
      throw new ConflictException(
        `Já existe uma empresa com o endereço "${slug}": escolha outro`,
      );
    }

    if (emailEmUso) {
      throw new ConflictException(
        'Esse e-mail já é de um usuário: cada e-mail entra em uma empresa só',
      );
    }

    const senhaProvisoria = randomBytes(12).toString('base64url');
    const senhaHash = await gerarHashSenha(senhaProvisoria);

    let criada: LinhaDaEmpresa;

    try {
      criada = await this.prisma.$transaction(async (tx) => {
        const empresa = await tx.clinica.create({
          data: {
            nome,
            slug,
            modeloDoRoteiro: dados.modeloDoRoteiro ?? ModeloDoRoteiro.GERAL,
            horarioAtendimento:
              HORARIO_PADRAO as unknown as Prisma.InputJsonValue,
          },
          select: { id: true },
        });

        await semearPadroesDaEmpresa(tx, empresa.id);

        await tx.usuario.create({
          data: {
            clinicaId: empresa.id,
            nome: adminNome,
            email: adminEmail,
            senhaHash,
            papel: PapelUsuario.ADMIN,
            deveTrocarSenha: true,
          },
        });

        return tx.clinica.findUniqueOrThrow({
          where: { id: empresa.id },
          select: SELECAO,
        });
      });
    } catch (erro) {
      // Corrida com outro cadastro igual entre a conferencia e a gravacao.
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002'
      ) {
        throw new ConflictException(
          'Endereço ou e-mail acabou de ser usado em outro cadastro',
        );
      }
      throw erro;
    }

    await this.auditoria.registrar({
      clinicaId: criada.id,
      usuarioId: autor.id,
      usuarioEmail: autor.email,
      usuarioPapel: autor.papel,
      acao: 'Empresa criada pela plataforma',
      recurso: 'plataforma',
      recursoId: criada.id,
      statusHttp: 201,
      detalhes: { modeloDoRoteiro: criada.modeloDoRoteiro },
    });

    this.logger.log(`Empresa ${slug} (${criada.id}) criada por ${autor.email}`);

    return {
      empresa: paraEmpresa(criada),
      admin: { nome: adminNome, email: adminEmail, senhaProvisoria },
    };
  }

  /**
   * Desativa ou reativa uma empresa (Lote 8). Desativada, ela:
   *
   *   - nao entra no painel (login e refresh ja conferiam `clinica.ativa`), e
   *     as sessoes abertas sao revogadas aqui. O token de acesso que ja esta
   *     no navegador vale ate expirar (15 minutos por padrao), como ao
   *     desativar um usuario;
   *   - nao recebe: o webhook descarta mensagens para empresa desativada;
   *   - nao envia: o `MetaApiClient` recusa o envio, inclusive de automacao e
   *     de divulgacao que ja estivesse na fila;
   *   - sai das varreduras de automacao.
   *
   * Nada e apagado: reativar devolve tudo como estava. A propria empresa do
   * operador nao pode ser desativada por ele, ou ele se trancaria fora.
   */
  async alterarSituacao(
    autor: UsuarioAutenticado,
    id: string,
    ativa: boolean,
  ): Promise<EmpresaDaPlataforma> {
    const atual = await this.prisma.clinica.findUnique({
      where: { id },
      select: { ativa: true, nome: true },
    });

    if (!atual) {
      throw new NotFoundException('Empresa não encontrada');
    }

    if (!ativa && id === autor.clinicaId) {
      throw new BadRequestException(
        'Esta é a empresa da sua própria conta: desativá-la tiraria o seu acesso à plataforma',
      );
    }

    if (atual.ativa === ativa) {
      throw new BadRequestException(
        ativa ? 'A empresa já está ativa' : 'A empresa já está desativada',
      );
    }

    const sessoesRevogadas = await this.prisma.$transaction(async (tx) => {
      await tx.clinica.update({ where: { id }, data: { ativa } });

      if (ativa) return 0;

      const { count } = await tx.refreshToken.updateMany({
        where: { usuario: { clinicaId: id }, revogadoEm: null },
        data: { revogadoEm: new Date() },
      });

      return count;
    });

    await this.auditoria.registrar({
      clinicaId: id,
      usuarioId: autor.id,
      usuarioEmail: autor.email,
      usuarioPapel: autor.papel,
      acao: ativa
        ? 'Empresa reativada pela plataforma'
        : 'Empresa desativada pela plataforma',
      recurso: 'plataforma',
      recursoId: id,
      statusHttp: 200,
      detalhes: ativa ? {} : { sessoesRevogadas },
    });

    this.logger.log(
      `Empresa ${atual.nome} (${id}) ${ativa ? 'reativada' : 'desativada'} por ${autor.email}`,
    );

    return this.obter(id);
  }

  /**
   * Teto do custo da Meta no mes so desta empresa (Lote 9). `null` volta ao
   * `META_ALERTA_CUSTO_MES` da plataforma; 0 tira o aviso desta empresa. So
   * avisa, na Plataforma e no painel da empresa: nada deixa de sair.
   */
  async definirTeto(
    autor: UsuarioAutenticado,
    id: string,
    teto: number | null,
  ): Promise<EmpresaDaPlataforma> {
    const atual = await this.prisma.clinica.findUnique({
      where: { id },
      select: { tetoCustoMetaMes: true },
    });

    if (!atual) {
      throw new NotFoundException('Empresa não encontrada');
    }

    const antes = emReais(atual.tetoCustoMetaMes);

    if (antes === teto) {
      throw new BadRequestException('Nada para alterar');
    }

    await this.prisma.clinica.update({
      where: { id },
      data: { tetoCustoMetaMes: teto },
    });

    // O valor entra na trilha: e o combinado de cobranca, nao um segredo.
    await this.auditoria.registrar({
      clinicaId: id,
      usuarioId: autor.id,
      usuarioEmail: autor.email,
      usuarioPapel: autor.papel,
      acao: 'Teto do custo da Meta alterado pela plataforma',
      recurso: 'plataforma',
      recursoId: id,
      statusHttp: 200,
      detalhes: { antes, depois: teto },
    });

    return this.obter(id);
  }

  /**
   * Liga ou desliga o lado a lado com a plataforma anterior (Lote 10). Ligado,
   * tudo o que chega e guardado e aparece no painel, mas bot, IA, automacoes
   * e avisos nao mandam nada; so a equipe envia. Desligado, o bot volta a
   * atender na proxima mensagem de cada cliente.
   */
  async definirLadoALado(
    autor: UsuarioAutenticado,
    id: string,
    ligado: boolean,
  ): Promise<EmpresaDaPlataforma> {
    const atual = await this.prisma.clinica.findUnique({
      where: { id },
      select: { ladoALadoDesde: true },
    });

    if (!atual) {
      throw new NotFoundException('Empresa não encontrada');
    }

    if (Boolean(atual.ladoALadoDesde) === ligado) {
      throw new BadRequestException('Nada para alterar');
    }

    await this.prisma.clinica.update({
      where: { id },
      data: { ladoALadoDesde: ligado ? new Date() : null },
    });

    await this.auditoria.registrar({
      clinicaId: id,
      usuarioId: autor.id,
      usuarioEmail: autor.email,
      usuarioPapel: autor.papel,
      acao: ligado
        ? 'Lado a lado com a plataforma anterior ligado pela plataforma'
        : 'Lado a lado com a plataforma anterior desligado pela plataforma',
      recurso: 'plataforma',
      recursoId: id,
      statusHttp: 200,
      detalhes: { ligado, desde: atual.ladoALadoDesde },
    });

    return this.obter(id);
  }
}
