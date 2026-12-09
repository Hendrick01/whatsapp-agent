import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MetaConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';

/** Com que numero e com que token uma empresa fala com a Graph. */
export interface CredenciaisMeta {
  /** Vazio so em desenvolvimento: o envio vira simulado. */
  accessToken: string;
  /** Numero da propria empresa. Nulo enquanto ela nao tem WhatsApp ligado. */
  phoneNumberId: string | null;
  /** Empresa desativada pela plataforma nao envia nada. */
  ativa: boolean;
}

/**
 * Credenciais da Meta de cada empresa (Lote 8).
 *
 * O recebimento ja era por empresa: o webhook acha a dona da mensagem pelo
 * `phone_number_id`. A saida, nao — tudo saia pelo numero e pelo token do
 * `.env`, e a segunda empresa responderia aos clientes dela pelo numero da
 * primeira. Agora:
 *
 *   - **O numero e sempre o da empresa.** Nao ha reserva no `.env` para ele:
 *     cair no numero de outra empresa e justamente o erro que se quer evitar.
 *     Empresa sem numero nao recebe nada, entao so lhe sobra o envio ativo
 *     (template de automacao), que falha com o motivo escrito.
 *   - **O token e o da empresa, ou o do `.env`.** O do `.env` e o da propria
 *     plataforma: um token de Usuario do Sistema com acesso a WABA do cliente
 *     serve a varias empresas, e e assim que a instalacao de uma empresa so
 *     continua funcionando sem mudar nada.
 *
 * O token fica cifrado no banco (`CAMPOS_CIFRADOS`) e e lido pelo cliente de
 * manutencao, que decifra; nenhuma rota do painel devolve esse campo.
 */
@Injectable()
export class CredenciaisMetaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async daEmpresa(clinicaId: string): Promise<CredenciaisMeta> {
    const empresa = await this.prisma
      .paraManutencao()
      .clinica.findUnique({
        where: { id: clinicaId },
        select: {
          metaPhoneNumberId: true,
          metaAccessToken: true,
          ativa: true,
        },
      });

    if (!empresa) {
      throw new NotFoundException(`Empresa ${clinicaId} nao encontrada`);
    }

    return {
      accessToken:
        empresa.metaAccessToken ||
        this.config.getOrThrow<MetaConfig>('meta').accessToken,
      phoneNumberId: empresa.metaPhoneNumberId,
      ativa: empresa.ativa,
    };
  }
}
