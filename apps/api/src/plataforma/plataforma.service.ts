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
}
