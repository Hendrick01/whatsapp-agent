import { formatarComoWhatsapp, textoDoBot } from '../../lib/roteiro';
import type { RoteiroDoBot, RoteiroPublico } from '../../types';

export type Cena = 'triagem' | 'foraDeHorario' | 'unidades' | 'avisos';

export const CENAS: { valor: Cena; rotulo: string }[] = [
  { valor: 'triagem', rotulo: 'Triagem completa' },
  { valor: 'foraDeHorario', rotulo: 'Fora do horário' },
  { valor: 'unidades', rotulo: 'Empresa com unidades' },
  { valor: 'avisos', rotulo: 'Respostas que o bot não entende' },
];

type Fala =
  | { de: 'clinica'; texto: string; botoes?: string[]; lista?: string }
  | { de: 'paciente'; texto: string }
  | { de: 'nota'; texto: string }
  | { de: 'lista'; itens: { titulo: string; descricao?: string }[] };

const NOME = 'Maria';

/**
 * Prévia no formato do celular (Lote 3, item 21): a conversa como o paciente
 * vê, com os textos do rascunho e o nome de exemplo "Maria". O consentimento
 * entra como a clínica não pode mudar.
 */
export function PreviaNoCelular({
  roteiro,
  fixos,
  cena,
}: {
  roteiro: RoteiroDoBot;
  fixos: RoteiroPublico['fixos'];
  cena: Cena;
}) {
  const clinica = fixos.nomeDaClinica;
  const falas = montarCena(cena, roteiro, fixos);

  return (
    <div className="celular" aria-label="Prévia no celular">
      <div className="celular-topo">{clinica}</div>
      <div className="celular-conversa">
        {falas.map((fala, indice) => (
          <FalaNaTela key={indice} fala={fala} />
        ))}
      </div>
    </div>
  );
}

function montarCena(
  cena: Cena,
  roteiro: RoteiroDoBot,
  fixos: RoteiroPublico['fixos'],
): Fala[] {
  const clinica = fixos.nomeDaClinica;
  const t = (
    chave: Parameters<typeof textoDoBot>[1],
    valores: Parameters<typeof textoDoBot>[2] = {},
  ) => textoDoBot(roteiro, chave, { empresa: clinica, ...valores });
  const primeiro = roteiro.servicos[0]?.titulo ?? '';

  // Fora do expediente a triagem corre igual (Lote 5); so a passagem para a
  // fila muda, dizendo quando a equipe responde.
  if (cena === 'foraDeHorario') {
    return [
      { de: 'paciente', texto: 'Oi, boa noite! Vi o anúncio de vocês' },
      {
        de: 'nota',
        texto: 'A triagem segue igual à do horário de atendimento. No fim:',
      },
      { de: 'paciente', texto: primeiro },
      {
        de: 'clinica',
        texto: t('handoffForaDeHorario', {
          nome: NOME,
          retorno: 'amanhã às 08:00',
        }),
      },
      { de: 'nota', texto: 'Quando o horário não permite calcular a volta:' },
      { de: 'clinica', texto: t('handoffForaDeHorario', { nome: NOME }) },
    ];
  }

  // Unidades de exemplo: a previa nao depende do cadastro (Lote 5).
  if (cena === 'unidades') {
    const sul = { titulo: 'Unidade Zona Sul', descricao: 'Av. Santo Amaro, 2000' };

    return [
      {
        de: 'nota',
        texto:
          'Só com duas ou mais unidades ativas, depois do serviço, quando a conversa ainda não tem unidade:',
      },
      {
        de: 'clinica',
        texto: t('perguntaUnidade', { nome: NOME }),
        lista: 'Ver unidades',
      },
      {
        de: 'lista',
        itens: [
          { titulo: 'Unidade Centro', descricao: 'Rua Augusta, 100' },
          sul,
        ],
      },
      { de: 'nota', texto: 'Quem manda a localização em vez de escolher:' },
      { de: 'paciente', texto: '📍 Localização' },
      {
        de: 'clinica',
        texto: `${t('unidadePelaLocalizacao', {
          unidade: sul.titulo,
          endereco: sul.descricao,
          km: '1,3',
        })}\n\n${t('handoff', { nome: NOME })}`,
      },
      { de: 'nota', texto: 'Resposta que não casa com nenhuma unidade:' },
      { de: 'paciente', texto: 'tanto faz' },
      { de: 'clinica', texto: t('unidadeInvalida') },
    ];
  }

  if (cena === 'avisos') {
    return [
      { de: 'clinica', texto: t('perguntaNome') },
      { de: 'paciente', texto: '123' },
      { de: 'clinica', texto: t('nomeInvalido') },
      ...(roteiro.perguntarIdade
        ? ([
            { de: 'nota', texto: 'Na idade:' },
            { de: 'paciente', texto: 'não sei' },
            { de: 'clinica', texto: t('idadeInvalida') },
          ] satisfies Fala[])
        : []),
      { de: 'nota', texto: 'Na lista de serviços:' },
      { de: 'paciente', texto: 'quero marcar' },
      { de: 'clinica', texto: t('servicoInvalido') },
      { de: 'nota', texto: 'Depois de três tentativas:' },
      { de: 'clinica', texto: t('handoffSemTriagem') },
      { de: 'nota', texto: 'Cliente que volta e cai com quem o atendeu:' },
      { de: 'clinica', texto: t('retornoAoAtendente', { atendente: 'Ana' }) },
    ];
  }

  return [
    { de: 'paciente', texto: 'Oi, vi o anúncio de vocês' },
    {
      de: 'clinica',
      texto: `${t('saudacao')}\n\n${fixos.consentimento}`,
      botoes: fixos.botoesConsentimento,
    },
    { de: 'paciente', texto: fixos.botoesConsentimento[0] ?? 'Aceito' },
    { de: 'clinica', texto: t('perguntaNome') },
    { de: 'paciente', texto: NOME },
    ...(roteiro.perguntarIdade
      ? ([
          { de: 'clinica', texto: t('perguntaIdade', { nome: NOME }) },
          { de: 'paciente', texto: '34' },
        ] satisfies Fala[])
      : []),
    {
      de: 'clinica',
      texto: t('perguntaServico', { nome: NOME }),
      lista: roteiro.rotuloLista,
    },
    { de: 'lista', itens: roteiro.servicos },
    { de: 'paciente', texto: primeiro },
    { de: 'clinica', texto: t('handoff', { nome: NOME }) },
  ];
}

function FalaNaTela({ fala }: { fala: Fala }) {
  if (fala.de === 'nota') {
    return <p className="celular-nota">{fala.texto}</p>;
  }

  if (fala.de === 'lista') {
    return (
      <ul className="celular-lista" aria-label="Lista aberta">
        {fala.itens.map((item, indice) => (
          <li key={indice}>
            <strong>{item.titulo || '(sem nome)'}</strong>
            {item.descricao && <span>{item.descricao}</span>}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className={`bolha bolha-${fala.de}`}>
      <p>
        {formatarComoWhatsapp(fala.texto).map((trecho, indice) =>
          trecho.negrito ? (
            <strong key={indice}>{trecho.texto}</strong>
          ) : trecho.italico ? (
            <em key={indice}>{trecho.texto}</em>
          ) : (
            <span key={indice}>{trecho.texto}</span>
          ),
        )}
      </p>
      {fala.de === 'clinica' && fala.botoes && (
        <div className="bolha-botoes">
          {fala.botoes.map((botao) => (
            <span key={botao}>{botao}</span>
          ))}
        </div>
      )}
      {fala.de === 'clinica' && fala.lista && (
        <div className="bolha-botoes">
          <span>☰ {fala.lista}</span>
        </div>
      )}
    </div>
  );
}
