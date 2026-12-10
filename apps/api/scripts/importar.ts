/**
 * Importa clientes e o historico de conversas de outra plataforma para uma
 * empresa (Lote 10, item 24 do comparativo com o guia).
 *
 *   npm run importar -w @whatsapp-agent/api -- --empresa minha-empresa \
 *     --origem "Kommo" --clientes clientes.csv --historico conversas.csv --simular
 *   docker compose exec api npm run importar -w @whatsapp-agent/api -- ...
 *
 * Rode primeiro com `--simular`: le tudo, compara com o que ja esta no banco
 * e mostra o que aconteceria, sem gravar nada. Sem `--simular`, grava numa
 * transacao so. A mesma importacao existe na aba Plataforma do painel; o
 * comando serve para arquivo grande demais para subir pelo navegador.
 *
 * `--empresa` aceita o slug ou o id. Vale mandar so uma das planilhas. O
 * arquivo pode vir do Excel ("CSV" ou "CSV UTF-8"), com ; ou virgula; os
 * modelos estao em docs/importacao/.
 */
import { NestFactory } from '@nestjs/core';
import { readFileSync } from 'node:fs';
import { AppModule } from '../src/app.module';
import { textoDaPlanilha } from '../src/importacao/arquivo';
import {
  ImportacaoService,
  ResumoDaImportacao,
} from '../src/importacao/importacao.service';
import { PrismaService } from '../src/prisma/prisma.service';

const USO =
  'Uso: npm run importar -w @whatsapp-agent/api -- --empresa <slug ou id> --origem "<plataforma>" [--clientes <arquivo.csv>] [--historico <arquivo.csv>] [--simular]';

function opcao(argumentos: string[], nome: string): string | undefined {
  const posicao = argumentos.indexOf(nome);

  return posicao >= 0 ? argumentos[posicao + 1] : undefined;
}

function linha(rotulo: string, valor: number): string {
  return `  ${rotulo.padEnd(16, '.')} ${valor}`;
}

function imprimir(resumo: ResumoDaImportacao): void {
  const { clientes, historico } = resumo;

  console.log(`Clientes: ${clientes.linhas} linha(s)`);
  console.log(linha('novos ', clientes.novos));
  console.log(linha('completados ', clientes.completados));
  console.log(linha('sem mudança ', clientes.semMudanca));
  console.log(linha('fora do prazo ', clientes.foraDoPrazo));
  console.log(linha('com erro ', clientes.comErro));
  console.log(linha('com aviso ', clientes.comAviso));
  if (clientes.soNoHistorico > 0) {
    console.log(
      `  dos novos, só do histórico (entram só com o número): ${clientes.soNoHistorico}`,
    );
  }

  if (historico.linhas > 0) {
    console.log(`Histórico: ${historico.linhas} linha(s)`);
    console.log(linha('importadas ', historico.importadas));
    console.log(linha('já importadas ', historico.jaImportadas));
    console.log(linha('fora do prazo ', historico.foraDoPrazo));
    console.log(linha('com erro ', historico.comErro));
  }

  if (resumo.etiquetasNovas.length > 0) {
    console.log(`Etiquetas novas: ${resumo.etiquetasNovas.join(', ')}`);
  }

  for (const planilha of ['clientes', 'historico'] as const) {
    if (resumo.colunasIgnoradas[planilha].length > 0) {
      console.log(
        `Colunas ignoradas (${planilha === 'clientes' ? 'clientes' : 'histórico'}): ${resumo.colunasIgnoradas[planilha].join(', ')}`,
      );
    }
  }

  if (resumo.totalDeOcorrencias > 0) {
    const mostradas = resumo.ocorrencias.length;
    console.log(
      mostradas < resumo.totalDeOcorrencias
        ? `\nOcorrências (as ${mostradas} primeiras de ${resumo.totalDeOcorrencias}):`
        : `\nOcorrências (${mostradas}):`,
    );

    for (const ocorrencia of resumo.ocorrencias) {
      console.log(
        `  ${ocorrencia.planilha === 'clientes' ? 'clientes ' : 'histórico'} linha ${String(ocorrencia.linha).padEnd(6)} ${ocorrencia.tipo.padEnd(14)} ${ocorrencia.motivo}`,
      );
    }
  }
}

async function main(): Promise<number> {
  const argumentos = process.argv.slice(2);
  const empresa = opcao(argumentos, '--empresa');
  const origem = opcao(argumentos, '--origem');
  const arquivoDeClientes = opcao(argumentos, '--clientes');
  const arquivoDoHistorico = opcao(argumentos, '--historico');
  const simular = argumentos.includes('--simular');

  if (!empresa || !origem || (!arquivoDeClientes && !arquivoDoHistorico)) {
    console.error(USO);
    return 2;
  }

  const arquivos: { clientes?: string; historico?: string } = {};

  for (const [campo, caminho] of [
    ['clientes', arquivoDeClientes],
    ['historico', arquivoDoHistorico],
  ] as const) {
    if (!caminho) continue;

    try {
      arquivos[campo] = textoDaPlanilha(readFileSync(caminho), campo);
    } catch (erro) {
      console.error(
        `Não deu para ler ${caminho}: ${erro instanceof Error ? erro.message : String(erro)}`,
      );
      return 1;
    }
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const prisma = app.get(PrismaService);
    const alvo = await prisma.clinica.findFirst({
      where: /^[0-9a-f-]{36}$/i.test(empresa)
        ? { id: empresa }
        : { slug: empresa },
      select: { id: true, nome: true, slug: true },
    });

    if (!alvo) {
      console.error(`Nenhuma empresa com o slug ou id "${empresa}".`);
      return 1;
    }

    const resultado = await app
      .get(ImportacaoService)
      .importar(alvo.id, arquivos, { simular, origem });

    console.log(
      `\nImportação para ${alvo.nome} (${alvo.slug}), vinda de ${resultado.resumo.origem}`,
    );
    console.log(
      simular
        ? 'SIMULAÇÃO: nada foi gravado.\n'
        : resultado.importacaoId
          ? `Gravada: importação ${resultado.importacaoId}.\n`
          : 'Nada para gravar: tudo o que a planilha traz já está aqui.\n',
    );
    imprimir(resultado.resumo);

    return 0;
  } catch (erro) {
    console.error(erro instanceof Error ? erro.message : String(erro));
    return 1;
  } finally {
    await app.close();
  }
}

main()
  .then((codigo) => process.exit(codigo))
  .catch((erro) => {
    console.error(erro);
    process.exit(1);
  });
