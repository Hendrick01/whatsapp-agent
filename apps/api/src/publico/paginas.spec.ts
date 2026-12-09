import {
  DadosDasPaginas,
  paginaDeExclusao,
  paginaDePrivacidade,
  pendencias,
} from './paginas';

function dados(parcial: Partial<DadosDasPaginas> = {}): DadosDasPaginas {
  return {
    operador: 'Sorriso Sistemas Ltda',
    documento: 'CNPJ 12.345.678/0001-90',
    contato: 'privacidade@sorriso.example',
    encarregado: 'Ana Souza',
    retencao: { leadMeses: 24, pacienteMeses: 60, recusaDias: 30 },
    assistente: false,
    transcricao: false,
    ...parcial,
  };
}

describe('paginas publicas de privacidade (Lote 4)', () => {
  it('politica traz operador, documento, contato e encarregado', () => {
    const html = paginaDePrivacidade(dados());

    expect(html).toContain('Sorriso Sistemas Ltda (CNPJ 12.345.678/0001-90)');
    expect(html).toContain('mailto:privacidade@sorriso.example');
    expect(html).toContain('Ana Souza, pelo e-mail');
    expect(html).not.toContain('Configuração incompleta');
  });

  it('prazos de retencao vem da configuracao', () => {
    const html = paginaDePrivacidade(
      dados({ retencao: { leadMeses: 12, pacienteMeses: 120, recusaDias: 7 } }),
    );

    expect(html).toContain('até 12 meses depois do último contato');
    expect(html).toContain('até 120 meses depois do último contato');
    expect(html).toContain('<li>Quem não deu o consentimento: 7 dias.</li>');
  });

  it('so fala do assistente e da transcricao quando estao configurados', () => {
    const sem = paginaDePrivacidade(dados());
    expect(sem).not.toContain('assistente automatizado');
    expect(sem).not.toContain('transcrição');

    const com = paginaDePrivacidade(
      dados({ assistente: true, transcricao: true }),
    );
    expect(com).toContain('assistente automatizado');
    expect(com).toContain('Nome e telefone não são enviados a ele');
    expect(com).toContain('os áudios que você manda são convertidos em texto');
  });

  it('configuracao vazia ainda responde, com aviso do que falta', () => {
    const vazio = dados({
      operador: '',
      documento: '',
      contato: '',
      encarregado: ' ',
    });

    expect(pendencias(vazio)).toEqual([
      'OPERADOR_NOME',
      'OPERADOR_DOCUMENTO',
      'PRIVACIDADE_CONTATO',
      'ENCARREGADO_NOME',
    ]);
    const html = paginaDePrivacidade(vazio);
    expect(html).toContain('Configuração incompleta');
    expect(html).toContain('<code>OPERADOR_NOME</code>');
    expect(html).toContain('O operador do sistema');
  });

  it('escapa o que vem da configuracao', () => {
    const html = paginaDePrivacidade(
      dados({ operador: '<script>alert(1)</script> & Cia' }),
    );

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; Cia');
  });

  it('pagina de exclusao diz como pedir e o que e apagado', () => {
    const html = paginaDeExclusao(
      dados({ retencao: { leadMeses: 24, pacienteMeses: 60, recusaDias: 15 } }),
    );

    expect(html).toContain('<h1>Como pedir a exclusão dos seus dados</h1>');
    expect(html).toContain('Pelo WhatsApp');
    expect(html).toContain('mailto:privacidade@sorriso.example');
    expect(html).toContain('o texto das mensagens, as fotos, os áudios');
    expect(html).toContain('anonimizado automaticamente em 15 dias');
  });

  it('falam de empresa e cliente, sem supor ramo (Lote 7)', () => {
    for (const html of [
      paginaDePrivacidade(dados({ assistente: true, transcricao: true })),
      paginaDeExclusao(dados()),
    ]) {
      expect(html).not.toMatch(
        /cl[ií]nica|paciente|odontol|prontu[aá]rio|consulta|tratamento que/i,
      );
    }
    expect(paginaDePrivacidade(dados())).toContain(
      'Cada empresa é a controladora dos dados dos seus clientes',
    );
  });

  it('as duas paginas se ligam e nao entram em busca', () => {
    for (const html of [
      paginaDePrivacidade(dados()),
      paginaDeExclusao(dados()),
    ]) {
      expect(html).toContain('href="/privacidade"');
      expect(html).toContain('href="/exclusao-de-dados"');
      expect(html).toContain('<meta name="robots" content="noindex">');
      expect(html).toContain('<html lang="pt-BR">');
    }
  });
});
