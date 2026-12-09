import { Controller, Get, Header } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SemAuditoria } from '../auditoria/auditoria.decorators';
import { Public } from '../auth/decorators';
import type {
  IaConfig,
  LgpdConfig,
  PrivacidadeConfig,
  TranscricaoConfig,
} from '../config/configuration';
import {
  DadosDasPaginas,
  paginaDeExclusao,
  paginaDePrivacidade,
} from './paginas';

/**
 * Paginas publicas que a Meta exige para publicar o app (Lote 4). No Nginx
 * elas tambem respondem em /privacidade e /exclusao-de-dados.
 */
@Controller('publico')
@Public()
@SemAuditoria()
export class PublicoController {
  constructor(private readonly config: ConfigService) {}

  @Get('privacidade')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=300')
  privacidade(): string {
    return paginaDePrivacidade(this.dados());
  }

  @Get('exclusao-de-dados')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=300')
  exclusao(): string {
    return paginaDeExclusao(this.dados());
  }

  private dados(): DadosDasPaginas {
    const privacidade =
      this.config.getOrThrow<PrivacidadeConfig>('privacidade');
    const lgpd = this.config.getOrThrow<LgpdConfig>('lgpd');

    return {
      ...privacidade,
      retencao: {
        leadMeses: lgpd.retencaoLeadMeses,
        pacienteMeses: lgpd.retencaoPacienteMeses,
        recusaDias: lgpd.retencaoRecusaDias,
      },
      assistente: Boolean(this.config.getOrThrow<IaConfig>('ia').url),
      transcricao: Boolean(
        this.config.getOrThrow<TranscricaoConfig>('transcricao').url,
      ),
    };
  }
}
