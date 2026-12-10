/**
 * Paginas publicas de privacidade e de exclusao de dados (Lote 4; partes 8.6
 * e 11.1 do guia). A Meta pede as duas URLs nas configuracoes do app antes
 * de publica-lo, e o paciente chega nelas pelo link do aviso de privacidade.
 *
 * Funcoes puras: recebem o que a configuracao diz e devolvem o HTML. O texto
 * so afirma o que o codigo faz (prazos de retencao lidos da configuracao,
 * campos cifrados, o que a anonimizacao apaga), e o paragrafo do assistente
 * e da transcricao so aparece quando o servidor deles esta configurado.
 *
 * E um modelo: antes de publicar, a revisao juridica do operador confere o
 * texto, como pede a parte 10.5 do guia para o assistente de IA.
 */

/** Data da ultima mudanca de conteudo destas paginas. */
export const VERSAO_DAS_PAGINAS = '9 de dezembro de 2026';

export interface DadosDasPaginas {
  operador: string;
  documento: string;
  contato: string;
  encarregado: string;
  retencao: { leadMeses: number; pacienteMeses: number; recusaDias: number };
  /** Servidor de IA configurado: o assistente pode estar ligado em alguma clinica. */
  assistente: boolean;
  /** Servidor de transcricao configurado. */
  transcricao: boolean;
}

export const escapar = (texto: string): string =>
  texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** O que falta configurar para a pagina poder ir para a Meta. */
export function pendencias(dados: DadosDasPaginas): string[] {
  const faltando: string[] = [];

  if (!dados.operador.trim()) faltando.push('OPERADOR_NOME');
  if (!dados.documento.trim()) faltando.push('OPERADOR_DOCUMENTO');
  if (!dados.contato.trim()) faltando.push('PRIVACIDADE_CONTATO');
  if (!dados.encarregado.trim()) faltando.push('ENCARREGADO_NOME');

  return faltando;
}

/** Tambem usado pela declaracao ao titular (Lote 11). */
export const ESTILO = `
  body { margin: 0; background: #f6f7f9; color: #1b2330;
    font: 16px/1.55 'Segoe UI', Arial, sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 32px 20px 48px;
    background: #fff; min-height: 100vh; box-sizing: border-box; }
  h1 { font-size: 1.7rem; margin: 0 0 4px; }
  h2 { font-size: 1.15rem; margin: 28px 0 8px; }
  .data { color: #5b6676; margin: 0 0 20px; }
  .incompleta { border-left: 4px solid #e3a33b; background: #fff4e0;
    padding: 10px 14px; margin: 0 0 20px; }
  li { margin-bottom: 6px; }
  a { color: #0b6b3a; }
  nav { margin-top: 32px; font-size: 0.95rem; }
`;

function documento(
  titulo: string,
  dados: DadosDasPaginas,
  corpo: string,
): string {
  const faltando = pendencias(dados);
  const aviso = faltando.length
    ? `<p class="incompleta" role="alert">Configuração incompleta: defina ${faltando
        .map((nome) => `<code>${nome}</code>`)
        .join(', ')} no servidor antes de enviar este endereço à Meta.</p>`
    : '';

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapar(titulo)}</title>
<style>${ESTILO}</style>
</head>
<body>
<main>
<h1>${escapar(titulo)}</h1>
<p class="data">Atualizada em ${VERSAO_DAS_PAGINAS}.</p>
${aviso}
${corpo}
<nav><a href="/privacidade">Política de privacidade</a> · <a href="/exclusao-de-dados">Como pedir a exclusão dos seus dados</a></nav>
</main>
</body>
</html>
`;
}

const operadorDe = (dados: DadosDasPaginas): string => {
  const nome = escapar(dados.operador.trim() || 'O operador do sistema');
  const doc = dados.documento.trim();

  return doc ? `${nome} (${escapar(doc)})` : nome;
};

const contatoDe = (dados: DadosDasPaginas): string => {
  const email = dados.contato.trim();

  return email
    ? `<a href="mailto:${escapar(email)}">${escapar(email)}</a>`
    : 'o e-mail de privacidade do operador';
};

export function paginaDePrivacidade(dados: DadosDasPaginas): string {
  const { leadMeses, pacienteMeses, recusaDias } = dados.retencao;
  const operador = operadorDe(dados);
  const contato = contatoDe(dados);
  const encarregado = escapar(dados.encarregado.trim());

  const automatizados: string[] = [];
  if (dados.assistente) {
    automatizados.push(
      '<li>Quando a empresa liga o assistente automatizado, ele lê as últimas mensagens da conversa para sugerir respostas à equipe ou responder sozinho perguntas como endereço e horário. Nome e telefone não são enviados a ele, números e e-mails escritos na conversa são mascarados, e assuntos de saúde ficam sempre com a equipe.</li>',
    );
  }
  if (dados.transcricao) {
    automatizados.push(
      '<li>Quando a empresa liga a transcrição, os áudios que você manda são convertidos em texto para a equipe ler.</li>',
    );
  }

  const corpo = `
<p>${operador} fornece o sistema de atendimento pelo WhatsApp usado pela empresa com quem você conversa. Cada empresa é a controladora dos dados dos seus clientes; ${operador} trata esses dados em nome dela, como operador, nos termos da Lei Geral de Proteção de Dados (Lei 13.709/2018).</p>

<h2>Que dados tratamos</h2>
<ul>
<li>O número do seu WhatsApp e o nome do seu perfil.</li>
<li>As mensagens, fotos, áudios, vídeos e documentos que você troca com a empresa.</li>
<li>O que você informa no atendimento: nome, cidade, o assunto da conversa e, quando a empresa pergunta, a idade.</li>
<li>Os horários marcados e se eles aconteceram.</li>
<li>Se você chegou por um anúncio ou link, a origem que o WhatsApp informa.</li>
</ul>

<h2>Para que usamos</h2>
<p>Para a empresa responder você, marcar e lembrar horários e acompanhar o próprio atendimento. Os dados não são vendidos nem usados para publicidade de terceiros. No começo da primeira conversa, pedimos o seu consentimento; sem ele, o atendimento por WhatsApp não continua.</p>

<h2>Com quem compartilhamos</h2>
<ul>
<li>Com a Meta, dona do WhatsApp, que transporta as mensagens.</li>
<li>Com o provedor do servidor onde o sistema roda.</li>
${automatizados.join('\n')}
</ul>
<p>O sistema não usa as conversas para treinar modelos de inteligência artificial.</p>

<h2>Por quanto tempo guardamos</h2>
<ul>
<li>Quem nunca chegou a ser atendido: até ${leadMeses} meses depois do último contato.</li>
<li>Quem já foi atendido: até ${pacienteMeses} meses depois do último contato, porque a empresa pode ter obrigação de guardar o histórico.</li>
<li>Quem não deu o consentimento: ${recusaDias} dias.</li>
</ul>
<p>Passado o prazo, os dados pessoais são anonimizados: nome, telefone, mensagens e arquivos são apagados, e fica só um registro sem identificação, usado em estatísticas.</p>

<h2>Como protegemos</h2>
<p>O nome, o assunto da conversa, as observações e o texto das mensagens ficam cifrados no banco de dados. A equipe da empresa entra com senha individual e pode usar verificação em duas etapas, e os acessos ficam registrados.</p>

<h2>Seus direitos</h2>
<p>Você pode confirmar se tratamos seus dados, ter acesso a eles, corrigi-los, pedir a anonimização ou a exclusão, saber com quem foram compartilhados e retirar o consentimento. Para isso, escreva na própria conversa do WhatsApp com a empresa ou para ${contato}. Veja também <a href="/exclusao-de-dados">como pedir a exclusão dos seus dados</a>.</p>

<h2>Encarregado de dados</h2>
<p>${encarregado ? `${encarregado}, pelo e-mail ${contato}.` : `Pelo e-mail ${contato}.`}</p>

<h2>Mudanças nesta política</h2>
<p>Quando esta política mudar, a data no topo desta página muda junto.</p>
`;

  return documento('Política de privacidade', dados, corpo);
}

export function paginaDeExclusao(dados: DadosDasPaginas): string {
  const contato = contatoDe(dados);

  const corpo = `
<p>Você pode pedir a exclusão dos seus dados a qualquer momento, sem precisar explicar o motivo.</p>

<h2>Como pedir</h2>
<ol>
<li>Pelo WhatsApp: escreva na conversa com a empresa, por exemplo "quero apagar meus dados".</li>
<li>Ou por e-mail, para ${contato}, informando o número de WhatsApp que você usou.</li>
</ol>

<h2>O que acontece depois</h2>
<p>A equipe da empresa confirma que o pedido é seu e anonimiza o cadastro. São apagados o seu nome, o telefone, o texto das mensagens, as fotos, os áudios e os documentos, e o que foi anotado sobre o atendimento. Fica só um registro sem identificação, usado em estatísticas.</p>
<p>Se você já foi atendido, a empresa pode ter a obrigação legal de guardar alguns registros do atendimento; nesse caso, ela informa o que precisa manter e por quanto tempo.</p>

<h2>Se você não aceitou no começo</h2>
<p>Quem responde "Não aceito" ao pedido de consentimento da primeira conversa tem o cadastro anonimizado automaticamente em ${dados.retencao.recusaDias} dias, sem precisar pedir.</p>
`;

  return documento('Como pedir a exclusão dos seus dados', dados, corpo);
}
