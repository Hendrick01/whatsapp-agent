import { CategoriaTemplate } from '@prisma/client';
import { avisoDeCategoria, sinaisDeOferta } from './cara-de-oferta';

describe('template com cara de oferta (Lote 4)', () => {
  it('acha a expressao sem ligar para acento nem maiuscula', () => {
    expect(
      sinaisDeOferta('PROMOÇÃO de clareamento: Aproveite, só hoje!'),
    ).toEqual(['promocao', 'aproveite', 'so hoje']);
  });

  it('percentual conta como sinal', () => {
    expect(sinaisDeOferta('Limpeza com 30% de desconto')).toEqual([
      'desconto',
      '%',
    ]);
  });

  it('palavra dentro de outra nao conta', () => {
    expect(sinaisDeOferta('Sua consulta foi descontada do plano')).toEqual([]);
  });

  it('lembrete e confirmacao de consulta passam sem aviso', () => {
    expect(
      avisoDeCategoria(
        CategoriaTemplate.UTILITY,
        'Olá, {{1}}! Passando para lembrar da sua consulta amanhã, {{2}}, na {{3}}. Podemos confirmar?',
      ),
    ).toBeNull();
  });

  it('o texto antigo do retorno_falta seria avisado; o novo, nao', () => {
    expect(
      avisoDeCategoria(
        CategoriaTemplate.UTILITY,
        'Olá, {{1}}! Sentimos sua falta na consulta de {{2}}. Quer que eu veja um novo horário para você?',
      ),
    ).toContain('"sentimos sua falta"');
    expect(
      avisoDeCategoria(
        CategoriaTemplate.UTILITY,
        'Olá, {{1}}. Sua consulta de {{2}} ficou em aberto. Quer remarcar? É só responder esta mensagem.',
      ),
    ).toBeNull();
  });

  it('marketing nao recebe aviso: ja esta na categoria certa', () => {
    expect(
      avisoDeCategoria(CategoriaTemplate.MARKETING, 'Promoção de clareamento'),
    ).toBeNull();
  });

  it('o aviso diz o que achou e o que fazer', () => {
    const aviso = avisoDeCategoria(
      CategoriaTemplate.UTILITY,
      'Ganhe um brinde na sua próxima consulta',
    );

    expect(aviso).toContain('"brinde"');
    expect(aviso).toContain('marketing');
    expect(aviso).toContain('cadastre como MARKETING');
  });
});
