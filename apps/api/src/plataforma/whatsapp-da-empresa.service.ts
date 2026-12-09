import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { UsuarioAutenticado } from '../auth/auth.types';
import { MetaConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import {
  conferirMeta,
  ItemDaConferencia,
} from '../whatsapp/conferencia-meta';
import { FETCH_META } from '../whatsapp/meta-api.client';
import { EmpresaDaPlataforma, PlataformaService } from './plataforma.service';

export interface LigacaoDoWhatsapp {
  /** `null` desliga; ausente, nao mexe. */
  phoneNumberId?: string | null;
  wabaId?: string | null;
  /** Token novo da empresa. Ausente, mantem o que estiver. */
  accessToken?: string;
  /** Volta a usar o token da plataforma (`META_ACCESS_TOKEN`). */
  removerToken?: boolean;
}

/**
 * WhatsApp de cada empresa, ligado pela area Plataforma (Lote 8).
 *
 * Antes o admin da propria empresa editava o `phone_number_id`, e com duas
 * empresas uma podia ligar o numero da outra e passar a receber as mensagens
 * dela. Agora so o operador liga — e o admin da empresa so ve.
 *
 * O token entra cifrado (cliente de manutencao, `CAMPOS_CIFRADOS`) e nunca
 * volta: a tela so sabe se a empresa tem token proprio ou usa o da plataforma.
 */
@Injectable()
export class WhatsappDaEmpresaService {
  private readonly logger = new Logger(WhatsappDaEmpresaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly plataforma: PlataformaService,
    private readonly config: ConfigService,
    @Inject(FETCH_META) private readonly buscar: typeof fetch,
  ) {}

  async ligar(
    autor: UsuarioAutenticado,
    empresaId: string,
    dados: LigacaoDoWhatsapp,
  ): Promise<EmpresaDaPlataforma> {
    if (dados.accessToken && dados.removerToken) {
      throw new BadRequestException(
        'Mande um token novo ou peça para voltar ao da plataforma, não os dois',
      );
    }

    const empresa = await this.prisma.clinica.findUnique({
      where: { id: empresaId },
      select: { id: true, nome: true },
    });

    if (!empresa) {
      throw new NotFoundException('Empresa não encontrada');
    }

    const limpo = (valor: string | null | undefined) =>
      valor === undefined ? undefined : valor?.trim() || null;
    const phoneNumberId = limpo(dados.phoneNumberId);
    const wabaId = limpo(dados.wabaId);

    if (phoneNumberId) {
      const dona = await this.prisma.clinica.findUnique({
        where: { metaPhoneNumberId: phoneNumberId },
        select: { id: true, nome: true },
      });

      if (dona && dona.id !== empresa.id) {
        throw new ConflictException(
          `Esse número já está ligado à empresa ${dona.nome}`,
        );
      }
    }

    const data: Prisma.ClinicaUpdateInput = {};
    const campos: string[] = [];

    if (phoneNumberId !== undefined) {
      data.metaPhoneNumberId = phoneNumberId;
      campos.push('numero');
    }

    if (wabaId !== undefined) {
      data.metaWabaId = wabaId;
      campos.push('waba');
    }

    if (dados.accessToken?.trim()) {
      data.metaAccessToken = dados.accessToken.trim();
      campos.push('token');
    } else if (dados.removerToken) {
      data.metaAccessToken = null;
      campos.push('token removido');
    }

    if (campos.length === 0) {
      throw new BadRequestException('Nada para alterar');
    }

    try {
      // Cliente de manutencao: e ele que cifra o token ao gravar.
      await this.prisma.paraManutencao().clinica.update({
        where: { id: empresa.id },
        data,
        select: { id: true },
      });
    } catch (erro) {
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002'
      ) {
        throw new ConflictException(
          'Esse número acabou de ser ligado a outra empresa',
        );
      }
      throw erro;
    }

    await this.auditoria.registrar({
      clinicaId: empresa.id,
      usuarioId: autor.id,
      usuarioEmail: autor.email,
      usuarioPapel: autor.papel,
      acao: 'WhatsApp da empresa alterado pela plataforma',
      recurso: 'plataforma',
      recursoId: empresa.id,
      statusHttp: 200,
      detalhes: { campos },
    });

    this.logger.log(
      `WhatsApp da empresa ${empresa.id} alterado por ${autor.email}: ${campos.join(', ')}`,
    );

    return this.plataforma.obter(empresa.id);
  }

  /**
   * A mesma conferencia do `npm run meta:conferir`, com o numero, a WABA e o
   * token desta empresa (o proprio ou, sem ele, o da plataforma). So le.
   */
  async conferir(empresaId: string): Promise<ItemDaConferencia[]> {
    const empresa = await this.prisma.paraManutencao().clinica.findUnique({
      where: { id: empresaId },
      select: {
        metaPhoneNumberId: true,
        metaWabaId: true,
        metaAccessToken: true,
        templates: {
          select: {
            nome: true,
            metaTemplateName: true,
            idioma: true,
            status: true,
          },
        },
      },
    });

    if (!empresa) {
      throw new NotFoundException('Empresa não encontrada');
    }

    const token =
      empresa.metaAccessToken ||
      this.config.getOrThrow<MetaConfig>('meta').accessToken;
    const faltando: ItemDaConferencia[] = [];

    if (!empresa.metaPhoneNumberId) {
      faltando.push({ nivel: 'erro', texto: 'Falta o phone number id da empresa' });
    }

    if (!empresa.metaWabaId) {
      faltando.push({ nivel: 'erro', texto: 'Falta o WABA id da empresa' });
    }

    if (!token) {
      faltando.push({
        nivel: 'erro',
        texto:
          'Sem token: a empresa não tem um e a plataforma também não (META_ACCESS_TOKEN)',
      });
    }

    if (faltando.length > 0 || !empresa.metaPhoneNumberId || !empresa.metaWabaId) {
      return faltando;
    }

    const itens = await conferirMeta({
      token,
      phoneNumberId: empresa.metaPhoneNumberId,
      wabaId: empresa.metaWabaId,
      templatesLocais: empresa.templates.map((template) => ({
        nome: template.metaTemplateName ?? template.nome,
        idioma: template.idioma,
        status: template.status,
      })),
      buscar: this.buscar,
    });

    return [
      {
        nivel: 'info',
        texto: empresa.metaAccessToken
          ? 'Conferido com o token próprio da empresa'
          : 'Conferido com o token da plataforma',
      },
      ...itens,
    ];
  }
}
