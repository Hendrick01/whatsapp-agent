import {
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MidiaConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { MetaApiClient } from '../whatsapp/meta-api.client';
import {
  caminhoRelativo,
  dentroDaPasta,
  ehMimePermitido,
  nomeParaDownload,
  normalizarMime,
} from './armazenamento';

export interface ArquivoParaEntrega {
  caminho: string;
  mime: string;
  nome: string;
}

/**
 * Midia recebida do paciente (Fase 15 / ETP16).
 *
 * O buraco que isto fecha existe desde a Fase 4: o webhook so entrega um
 * `media_id`, o painel mostrava o nome do arquivo e nada mais, e paciente que
 * manda foto do dente — que e metade do primeiro contato de uma clinica —
 * ficava invisivel.
 *
 * Decisoes que valem registrar:
 *
 * *Volume local, nao objeto na nuvem.* Uma clinica cabe folgada em disco de VPS,
 * o arquivo entra no mesmo backup diario e nao ha mais uma credencial para
 * vazar. Trocar por S3 depois e trocar as duas chamadas de disco deste arquivo.
 *
 * *Nada e servido publicamente.* O arquivo sai pela API, autenticado e escopado
 * pela clinica do token. URL publica de midia seria prontuario acessivel por
 * link compartilhado — e link vaza por WhatsApp, que e justamente onde estamos.
 *
 * *O download roda na fila, nao no webhook.* A Meta reenvia o webhook que demora
 * a responder; baixar um video de 16 MB dentro da ingestao transformaria uma
 * conexao lenta em mensagem duplicada.
 */
@Injectable()
export class MidiaService {
  private readonly logger = new Logger(MidiaService.name);
  private readonly config: MidiaConfig;

  constructor(
    private readonly prisma: PrismaService,
    private readonly meta: MetaApiClient,
    config: ConfigService,
  ) {
    this.config = config.getOrThrow<MidiaConfig>('midia');
  }

  /**
   * Baixa a midia de uma mensagem e grava no disco. Idempotente: mensagem que
   * ja tem arquivo nao baixa de novo, porque a fila repete.
   */
  async baixarEArmazenar(
    clinicaId: string,
    mensagemId: string,
  ): Promise<{ baixada: boolean; motivo?: string }> {
    const prisma = this.prisma.paraClinica(clinicaId);
    const mensagem = await prisma.mensagem.findUnique({
      where: { id: mensagemId },
      select: { id: true, arquivoId: true, arquivoUrl: true, arquivoMime: true },
    });

    if (!mensagem?.arquivoId) {
      return { baixada: false, motivo: 'mensagem sem midia' };
    }

    if (mensagem.arquivoUrl) {
      return { baixada: false, motivo: 'ja baixada' };
    }

    const midia = await this.meta.baixarMidia(clinicaId, mensagem.arquivoId);
    // O mime que vale e o da resposta da Meta: o do webhook e declarado pelo
    // aparelho do paciente e nem sempre bate com o que chega. A excecao e o
    // download simulado (sem META_ACCESS_TOKEN), cujo `text/plain` e do
    // arquivo de mentira, nao da midia do paciente: deixa-lo vencer apagaria o
    // unico mime verdadeiro que existe em desenvolvimento — e era o que fazia
    // o `simula:webhook` falhar ou passar conforme a fila de midia chegasse
    // antes ou depois da conferencia.
    const mime = normalizarMime(
      (midia.simulada ? mensagem.arquivoMime : midia.mime) ||
        midia.mime ||
        mensagem.arquivoMime,
    );

    if (!ehMimePermitido(mime)) {
      // Nao e erro de infraestrutura: repetir na fila nao mudaria o resultado.
      throw new UnsupportedMediaTypeException(
        `Tipo de midia nao aceito: ${mime || 'desconhecido'}`,
      );
    }

    if (midia.conteudo.byteLength > this.config.tamanhoMaximoBytes) {
      throw new PayloadTooLargeException(
        `Midia de ${Math.round(midia.conteudo.byteLength / 1024)} KB acima do limite`,
      );
    }

    const relativo = caminhoRelativo(clinicaId, randomUUID(), mime);
    const absoluto = join(this.config.pasta, relativo);

    await mkdir(dirname(absoluto), { recursive: true });
    await writeFile(absoluto, midia.conteudo, { mode: 0o600 });

    // O banco guarda o caminho **relativo**: mudar MIDIA_DIR ou mover o volume
    // nao pode invalidar o que ja foi recebido.
    await prisma.mensagem.update({
      where: { id: mensagem.id },
      data: { arquivoUrl: relativo, arquivoMime: mime },
    });

    this.logger.log(
      `Midia da mensagem ${mensagem.id} armazenada (${midia.conteudo.byteLength} bytes${
        midia.simulada ? ', simulada' : ''
      })`,
    );

    return { baixada: true };
  }

  /**
   * Grava o arquivo que o atendente vai mandar (Lote 2) e devolve o caminho
   * relativo. Fica na mesma pasta e com as mesmas regras da midia recebida: o
   * painel mostra o que o paciente recebeu, e a anonimizacao apaga os dois.
   */
  async armazenarEnviada(
    clinicaId: string,
    conteudo: Buffer,
    mime: string,
  ): Promise<string> {
    const relativo = caminhoRelativo(clinicaId, randomUUID(), mime);
    const absoluto = join(this.config.pasta, relativo);

    await mkdir(dirname(absoluto), { recursive: true });
    await writeFile(absoluto, conteudo, { mode: 0o600 });

    return relativo;
  }

  /** Apaga um arquivo enviado que nao chegou a virar mensagem. */
  async descartarEnviada(relativo: string): Promise<void> {
    if (!dentroDaPasta(this.config.pasta, relativo)) return;

    await rm(join(this.config.pasta, relativo), { force: true });
  }

  /**
   * Localiza o arquivo de uma mensagem, ja escopado pela clinica do token. Com
   * `porUnidade` (Lote 5), so de conversa que quem pede enxerga.
   */
  async abrir(
    clinicaId: string,
    mensagemId: string,
    porUnidade: Prisma.ConversaWhereInput | null = null,
  ): Promise<ArquivoParaEntrega> {
    const prisma = this.prisma.paraClinica(clinicaId);
    const mensagem = await prisma.mensagem.findUnique({
      where: { id: mensagemId },
      select: {
        id: true,
        conversaId: true,
        arquivoUrl: true,
        arquivoMime: true,
        arquivoNome: true,
      },
    });

    const visivel =
      !mensagem ||
      !porUnidade ||
      (await prisma.conversa.count({
        where: { id: mensagem.conversaId, AND: [porUnidade] },
      })) > 0;

    if (!mensagem?.arquivoUrl || !visivel) {
      // Mesma resposta para "nao existe", "ainda nao baixou" e "e de outra
      // clinica": distinguir contaria a quem perguntou o que existe do outro lado.
      throw new NotFoundException('Arquivo nao disponivel');
    }

    if (!dentroDaPasta(this.config.pasta, mensagem.arquivoUrl)) {
      this.logger.error(
        `Caminho de midia fora da pasta na mensagem ${mensagem.id}: ${mensagem.arquivoUrl}`,
      );
      throw new NotFoundException('Arquivo nao disponivel');
    }

    return {
      caminho: join(this.config.pasta, mensagem.arquivoUrl),
      mime: mensagem.arquivoMime ?? 'application/octet-stream',
      nome: nomeParaDownload(
        mensagem.arquivoNome,
        mensagem.arquivoMime,
        mensagem.id,
      ),
    };
  }

  /**
   * Caminho no disco de um arquivo gravado, so se ele ainda existe e esta
   * dentro da pasta de midia. Usado pela exportacao do titular (Lote 11).
   */
  caminhoNoDisco(relativo: string | null): string | null {
    if (!relativo || !dentroDaPasta(this.config.pasta, relativo)) {
      return null;
    }

    const caminho = join(this.config.pasta, relativo);

    return existsSync(caminho) ? caminho : null;
  }

  /** O nome com que o arquivo de uma mensagem e entregue. */
  nomeDoArquivo(mensagem: {
    id: string;
    arquivoNome: string | null;
    arquivoMime: string | null;
  }): string {
    return nomeParaDownload(mensagem.arquivoNome, mensagem.arquivoMime, mensagem.id);
  }

  /**
   * Apaga os arquivos de um cliente. Chamado pela anonimizacao da ETP15: sem
   * isto a retencao limparia as colunas e deixaria a foto do paciente no disco,
   * o que faria da anonimizacao uma formalidade.
   */
  async apagarDoCliente(clinicaId: string, clienteId: string): Promise<number> {
    const mensagens = await this.prisma.paraClinica(clinicaId).mensagem.findMany({
      where: { conversa: { clienteId }, arquivoUrl: { not: null } },
      select: { id: true, arquivoUrl: true },
    });

    let apagados = 0;

    for (const mensagem of mensagens) {
      const relativo = mensagem.arquivoUrl;

      if (!relativo || !dentroDaPasta(this.config.pasta, relativo)) {
        continue;
      }

      try {
        await rm(join(this.config.pasta, relativo), { force: true });
        apagados += 1;
      } catch (erro) {
        // Falhar aqui nao pode abortar a anonimizacao: o banco e a parte que
        // precisa ficar limpa, e o arquivo orfao vira alerta no log.
        this.logger.error(
          `Nao foi possivel apagar ${relativo}: ${
            erro instanceof Error ? erro.message : String(erro)
          }`,
        );
      }
    }

    return apagados;
  }
}
