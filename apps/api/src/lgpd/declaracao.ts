import { TipoMensagem } from '@prisma/client';
import { ESTILO, escapar } from '../publico/paginas';
import {
  DadosDoTitular,
  LadoDaMensagem,
  MensagemDoTitular,
} from './titular.service';

/**
 * Declaracao clara e completa ao titular (LGPD, art. 19, II): de onde vieram
 * os dados, para que servem, com quem foram compartilhados, por quanto tempo
 * ficam, quem responde por eles e quais sao os direitos da pessoa. Vai no
 * .zip ao lado do `dados.json` (a copia completa em formato reutilizavel, art.
 * 19, par. 3) e abre em qualquer navegador, sem internet: os arquivos sao
 * links relativos para a pasta `arquivos/`.
 *
 * Funcao pura sobre o que o TitularService montou; nao le nada de novo.
 */

const LADOS: Record<LadoDaMensagem, string> = {
  cliente: 'Você',
  bot: 'Atendimento automático',
  equipe: 'Equipe da empresa',
  automacao: 'Mensagem automática',
};

const TIPOS: Partial<Record<TipoMensagem, string>> = {
  IMAGEM: 'Foto',
  AUDIO: 'Áudio',
  VIDEO: 'Vídeo',
  DOCUMENTO: 'Documento',
  STICKER: 'Figurinha',
  LOCALIZACAO: 'Localização',
  CONTATO: 'Contato',
};

const ENTREGAS: Record<NonNullable<MensagemDoTitular['entrega']>, string> = {
  enviada: 'enviada',
  entregue: 'entregue',
  lida: 'lida',
  'nao entregue': 'não entregue',
};

const ESTILO_DA_DECLARACAO = `${ESTILO}
  table { border-collapse: collapse; width: 100%; font-size: 0.95rem; }
  th, td { text-align: left; vertical-align: top; padding: 6px 8px;
    border-bottom: 1px solid #e3e7ec; }
  th { color: #5b6676; font-weight: 600; width: 34%; }
  .conversa { border: 1px solid #e3e7ec; border-radius: 8px; padding: 10px 14px;
    margin: 0 0 14px; }
  .mensagem { margin: 8px 0; }
  .quem { color: #5b6676; font-size: 0.85rem; }
  .citacao { border-left: 3px solid #cfd6de; margin: 8px 0; padding: 4px 12px;
    color: #384252; }
  @media print { main { min-height: 0; } a { color: inherit; } }
`;

/** Data e hora no fuso da empresa, como a pessoa ve no WhatsApp. */
function quando(iso: string, fuso: string, comHora = true): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: fuso,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    ...(comHora ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(new Date(iso));
}

/** `aaaa-mm-dd` sem fuso (colunas so de data). */
const diaDe = (aaaaMmDd: string): string =>
  aaaaMmDd.split('-').reverse().join('/');

const linha = (rotulo: string, valor: string | number | null): string =>
  valor === null || valor === ''
    ? ''
    : `<tr><th>${escapar(rotulo)}</th><td>${escapar(String(valor))}</td></tr>`;

const plural = (quantidade: number, um: string, varios: string): string =>
  `${quantidade} ${quantidade === 1 ? um : varios}`;

function contatoEmHtml(contato: string): string {
  const texto = escapar(contato);

  return contato.includes('@')
    ? `<a href="mailto:${texto}">${texto}</a>`
    : texto;
}

function mensagemEmHtml(mensagem: MensagemDoTitular, fuso: string): string {
  const partes: string[] = [];

  if (mensagem.texto) {
    partes.push(escapar(mensagem.texto).replace(/\n/g, '<br>'));
  }

  if (mensagem.transcricao) {
    partes.push(`<em>Transcrição do áudio:</em> ${escapar(mensagem.transcricao)}`);
  }

  const tipo = TIPOS[mensagem.tipo];

  if (mensagem.arquivo) {
    // Nome vindo do WhatsApp pode ter espaco, # ou ?: cada parte vai codificada.
    const href = mensagem.arquivo.split('/').map(encodeURIComponent).join('/');

    partes.push(
      `<a href="${escapar(href)}">${escapar(tipo ?? 'Arquivo')}: ${escapar(
        mensagem.arquivo.replace(/^arquivos\//, ''),
      )}</a>`,
    );
  } else if (tipo && !mensagem.texto) {
    partes.push(`<em>${escapar(tipo)} (o arquivo não está mais guardado)</em>`);
  }

  const entrega = mensagem.entrega ? ` · ${ENTREGAS[mensagem.entrega]}` : '';

  return `<div class="mensagem"><div class="quem">${escapar(
    LADOS[mensagem.de],
  )} · ${quando(mensagem.enviadaEm, fuso)}${entrega}</div>${
    partes.join('<br>') || '<em>(sem conteúdo)</em>'
  }</div>`;
}

export function declaracaoDoTitular(dados: DadosDoTitular): string {
  const fuso = dados.empresa.fusoHorario;
  const { controlador, operador } = dados.responsaveis;
  const { cadastro, consentimento, importacao } = dados;
  const empresa = escapar(controlador.razaoSocial ?? controlador.nome);
  const mensagens = dados.conversas.reduce(
    (total, conversa) => total + conversa.mensagens.length,
    0,
  );
  const arquivos = dados.conversas.reduce(
    (total, conversa) =>
      total + conversa.mensagens.filter((mensagem) => mensagem.arquivo).length,
    0,
  );

  // --- Quem responde ------------------------------------------------------
  const identificacao = [
    `<strong>${empresa}</strong>`,
    controlador.razaoSocial && controlador.razaoSocial !== controlador.nome
      ? ` (${escapar(controlador.nome)})`
      : '',
    controlador.documento ? `, ${escapar(controlador.documento)}` : '',
  ].join('');
  const encarregado = controlador.encarregado
    ? `<p>Encarregado pelo tratamento de dados: ${escapar(controlador.encarregado)}${
        controlador.contato ? `, pelo contato ${contatoEmHtml(controlador.contato)}` : ''
      }.</p>`
    : controlador.contato
      ? `<p>Contato para pedidos sobre dados pessoais: ${contatoEmHtml(controlador.contato)}.</p>`
      : '';
  const operadorEmHtml = operador.nome
    ? `<p>O sistema de atendimento é fornecido por ${escapar(operador.nome)}${
        operador.documento ? ` (${escapar(operador.documento)})` : ''
      }, que trata os dados em nome da empresa, como operador.</p>`
    : '';

  // --- De onde vieram ------------------------------------------------------
  const anuncios = [
    ...new Set(
      dados.conversas
        .map((conversa) => conversa.anuncio)
        .filter((anuncio): anuncio is string => Boolean(anuncio)),
    ),
  ];
  const origens = [
    `<li>Do seu contato com a empresa pelo WhatsApp: o cadastro foi criado em ${quando(
      cadastro.cadastradoEm,
      fuso,
    )}.</li>`,
    cadastro.origem
      ? `<li>Como você chegou, segundo o registro da empresa: ${escapar(cadastro.origem)}${
          cadastro.campanha ? `, campanha ${escapar(cadastro.campanha)}` : ''
        }.</li>`
      : '',
    anuncios.length
      ? `<li>O WhatsApp informou que a conversa começou por ${
          anuncios.length === 1 ? 'um anúncio' : 'anúncios'
        }: ${anuncios.map(escapar).join('; ')}.</li>`
      : '',
    importacao
      ? `<li>Parte dos dados veio do sistema que a empresa usava antes (${escapar(
          importacao.plataforma,
        )}), trazida em ${quando(importacao.importadoEm, fuso, false)}.</li>`
      : '',
    '<li>O que você ou a equipe escreveram durante o atendimento, como o assunto, as observações e os horários marcados.</li>',
  ].join('\n');

  // --- Consentimento -------------------------------------------------------
  let consentimentoEmHtml: string;

  if (consentimento.aceitoEm) {
    consentimentoEmHtml = `<p>Você aceitou o tratamento dos seus dados em ${quando(
      consentimento.aceitoEm,
      fuso,
    )}. O texto que você aceitou foi:</p>
<p class="citacao">${escapar(consentimento.texto ?? '').replace(/\n/g, '<br>')}</p>
<p>Você pode retirar esse consentimento quando quiser, pelos mesmos canais dos seus direitos abaixo.</p>`;
  } else if (consentimento.recusadoEm) {
    consentimentoEmHtml = `<p>Você não aceitou o pedido de consentimento em ${quando(
      consentimento.recusadoEm,
      fuso,
    )}. Por isso o atendimento por WhatsApp não continuou, e os dados são anonimizados no prazo abaixo.</p>`;
  } else {
    consentimentoEmHtml =
      '<p>Não há registro de que você tenha respondido ao pedido de consentimento.</p>';
  }

  // --- Compartilhamento ----------------------------------------------------
  const compartilhamento = dados.compartilhamento
    .map(
      (item) =>
        `<li><strong>${escapar(item.com)}</strong>: para ${escapar(item.para)}.</li>`,
    )
    .join('\n');

  // --- O que esta guardado -------------------------------------------------
  const cadastroEmHtml = [
    linha('Nome', cadastro.nome),
    linha('WhatsApp', cadastro.telefone),
    linha('E-mail', cadastro.email),
    linha('Idade', cadastro.idade),
    linha('Cidade', cadastro.cidade),
    linha('Assunto', cadastro.assunto),
    linha('Observações da equipe', cadastro.observacoes),
    linha('Etapa do atendimento', cadastro.etapa),
    linha('Motivo de não ter seguido', cadastro.motivoDaPerda),
    linha('Retomar o contato em', cadastro.retomarEm ? diaDe(cadastro.retomarEm) : null),
    linha('Etiquetas', cadastro.etiquetas.join(', ')),
    linha(
      'Último contato no sistema anterior',
      importacao?.ultimoContatoLa ? quando(importacao.ultimoContatoLa, fuso) : null,
    ),
    linha('Última alteração do cadastro', quando(cadastro.alteradoEm, fuso)),
  ].join('\n');

  const resumo = [
    plural(dados.conversas.length, 'conversa', 'conversas'),
    plural(mensagens, 'mensagem', 'mensagens'),
    plural(arquivos, 'arquivo', 'arquivos'),
    plural(dados.agendamentos.length, 'horário marcado', 'horários marcados'),
    ...(dados.historicoAnterior.length
      ? [plural(dados.historicoAnterior.length, 'mensagem do sistema anterior', 'mensagens do sistema anterior')]
      : []),
  ].join(', ');

  const agendamentosEmHtml = dados.agendamentos.length
    ? `<h3>Horários marcados</h3>
<table>
<tr><th>Quando</th><th>Situação</th><th>Detalhes</th></tr>
${dados.agendamentos
  .map((agendamento) => {
    const detalhes = [
      agendamento.procedimento,
      agendamento.profissional && `com ${agendamento.profissional}`,
      agendamento.observacao,
      agendamento.valor && `R$ ${agendamento.valor.replace('.', ',')}`,
    ]
      .filter(Boolean)
      .map((parte) => escapar(String(parte)))
      .join(' · ');

    return `<tr><td>${quando(agendamento.inicioEm, fuso)} (${agendamento.duracaoMinutos} min)</td><td>${escapar(
      agendamento.situacao,
    )}</td><td>${detalhes}</td></tr>`;
  })
  .join('\n')}
</table>`
    : '';

  const conversasEmHtml = dados.conversas
    .map((conversa) => {
      const sobre = [
        `Começou em ${quando(conversa.iniciadaEm, fuso)}`,
        conversa.encerradaEm ? `encerrada em ${quando(conversa.encerradaEm, fuso)}` : '',
        conversa.unidade ? `unidade ${escapar(conversa.unidade)}` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      return `<div class="conversa"><div class="quem">${sobre}</div>
${conversa.mensagens.map((mensagem) => mensagemEmHtml(mensagem, fuso)).join('\n')}
</div>`;
    })
    .join('\n');

  const anteriorEmHtml = dados.historicoAnterior.length
    ? `<h3>Mensagens do sistema anterior</h3>
<div class="conversa">
${dados.historicoAnterior
  .map(
    (mensagem) =>
      `<div class="mensagem"><div class="quem">${
        mensagem.de === 'cliente' ? 'Você' : 'Empresa'
      } · ${quando(mensagem.enviadaEm, fuso)}</div>${escapar(mensagem.texto).replace(
        /\n/g,
        '<br>',
      )}</div>`,
  )
  .join('\n')}
</div>`
    : '';

  const contatoDosDireitos = controlador.contato
    ? `escreva na própria conversa do WhatsApp com a empresa ou para ${contatoEmHtml(controlador.contato)}`
    : 'escreva na própria conversa do WhatsApp com a empresa';

  const titulo = `Seus dados pessoais em ${controlador.nome}`;

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapar(titulo)}</title>
<style>${ESTILO_DA_DECLARACAO}</style>
</head>
<body>
<main>
<h1>${escapar(titulo)}</h1>
<p class="data">Declaração gerada em ${quando(dados.geradoEm, fuso)}, a seu pedido, nos termos do art. 19 da Lei Geral de Proteção de Dados (Lei 13.709/2018).</p>

<h2>Quem responde pelos seus dados</h2>
<p>${identificacao} é a controladora dos seus dados: é ela quem decide como eles são usados.</p>
${encarregado}
${operadorEmHtml}

<h2>O que a empresa guarda sobre você</h2>
<p>Em resumo: ${resumo}. Tudo está abaixo e, em formato que outros sistemas leem, no arquivo <code>dados.json</code> que veio junto com esta declaração. Fotos, áudios e documentos estão na pasta <code>arquivos</code>.</p>
<table>
${cadastroEmHtml}
</table>

<h2>De onde vieram</h2>
<ul>
${origens}
</ul>

<h2>Para que são usados</h2>
<p>Para a empresa responder você, marcar e lembrar horários e acompanhar o próprio atendimento. Os dados não são vendidos nem usados para publicidade de terceiros.</p>
${consentimentoEmHtml}

<h2>Com quem foram compartilhados</h2>
<ul>
${compartilhamento}
</ul>
<p>O sistema não usa as conversas para treinar modelos de inteligência artificial.</p>

<h2>Por quanto tempo ficam guardados</h2>
<p>${escapar(dados.guarda.descricao)}</p>
<p>Passado o prazo, os dados pessoais são anonimizados: nome, telefone, mensagens e arquivos são apagados, e fica só um registro sem identificação, usado em estatísticas.</p>

<h2>Seus direitos</h2>
<p>Pela LGPD (art. 18), você pode, a qualquer momento:</p>
<ul>
<li>confirmar se a empresa trata dados seus e ter acesso a eles, como nesta declaração;</li>
<li>corrigir dados incompletos, errados ou desatualizados;</li>
<li>pedir a anonimização, o bloqueio ou a eliminação do que for desnecessário ou excessivo;</li>
<li>levar seus dados a outro fornecedor (portabilidade), usando o arquivo <code>dados.json</code>;</li>
<li>pedir a eliminação dos dados tratados com o seu consentimento;</li>
<li>saber com quem eles foram compartilhados, como acima;</li>
<li>saber que pode não dar o consentimento, e o que acontece se não der;</li>
<li>retirar o consentimento.</li>
</ul>
<p>Para qualquer um desses pedidos, ${contatoDosDireitos}. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).</p>

<h2>O histórico completo</h2>
${agendamentosEmHtml}
${dados.conversas.length ? `<h3>Conversas pelo WhatsApp</h3>\n${conversasEmHtml}` : '<p>Não há conversas guardadas.</p>'}
${anteriorEmHtml}
</main>
</body>
</html>
`;
}
