import { CategoriaTemplate, StatusAprovacaoMeta } from '@prisma/client';
import type { EventoTemplate } from '../whatsapp/payload';
import { mudancaDoEvento } from './eventos-meta';

function evento(campos: Partial<EventoTemplate>): EventoTemplate {
  return {
    tipo: 'TEMPLATE',
    campo: 'message_template_status_update',
    chaveDedup: 'tpl:x',
    payload: {},
    nomeTemplate: 'lembrete_consulta',
    idioma: 'pt_BR',
    ocorridoEm: 1765000000000,
    ...campos,
  };
}

describe('mudancaDoEvento: status', () => {
  it.each([
    ['APPROVED', StatusAprovacaoMeta.APROVADO, false],
    ['REINSTATED', StatusAprovacaoMeta.APROVADO, false],
    ['PENDING', StatusAprovacaoMeta.PENDENTE, false],
    ['IN_APPEAL', StatusAprovacaoMeta.PENDENTE, false],
    ['REJECTED', StatusAprovacaoMeta.REJEITADO, true],
    ['PAUSED', StatusAprovacaoMeta.PAUSADO, true],
    ['DISABLED', StatusAprovacaoMeta.DESATIVADO, true],
    ['PENDING_DELETION', StatusAprovacaoMeta.DESATIVADO, true],
    ['DELETED', StatusAprovacaoMeta.DESATIVADO, true],
    ['ARCHIVED', StatusAprovacaoMeta.DESATIVADO, true],
  ])('%s vira %s (alerta: %s)', (codigo, status, alerta) => {
    expect(mudancaDoEvento(evento({ eventoMeta: codigo }))).toMatchObject({
      status,
      alerta,
    });
  });

  it('aprovacao limpa um motivo antigo', () => {
    expect(
      mudancaDoEvento(evento({ eventoMeta: 'APPROVED' }))?.motivo,
    ).toBeNull();
  });

  it('rejeicao leva o motivo da Meta para o painel', () => {
    expect(
      mudancaDoEvento(
        evento({ eventoMeta: 'REJECTED', motivo: 'INCORRECT_CATEGORY' }),
      )?.motivo,
    ).toBe('Rejeitado pela Meta (INCORRECT_CATEGORY)');
  });

  it('pausa leva o detalhe que a Meta mandou junto', () => {
    expect(
      mudancaDoEvento(
        evento({ eventoMeta: 'PAUSED', detalhe: 'FIRST_PAUSE: 3 horas' }),
      )?.motivo,
    ).toBe('Pausado pela Meta por qualidade baixa (FIRST_PAUSE: 3 horas)');
  });

  it('sinalizacao avisa sem mudar o status: o template ainda envia', () => {
    const mudanca = mudancaDoEvento(evento({ eventoMeta: 'FLAGGED' }));

    expect(mudanca?.status).toBeUndefined();
    expect(mudanca?.alerta).toBe(true);
    expect(mudanca?.motivo).toMatch(/pode ser pausado/);
  });

  it('evento que nao conhecemos nao muda nada', () => {
    expect(
      mudancaDoEvento(evento({ eventoMeta: 'ALGO_NOVO' })),
    ).toBeUndefined();
    expect(mudancaDoEvento(evento({}))).toBeUndefined();
  });
});

describe('mudancaDoEvento: categoria', () => {
  const categoria = (campos: Partial<EventoTemplate>) =>
    mudancaDoEvento(evento({ campo: 'template_category_update', ...campos }));

  it('reclassificacao feita muda a categoria e alerta quando vira marketing', () => {
    expect(
      categoria({ categoriaAnterior: 'UTILITY', categoriaNova: 'MARKETING' }),
    ).toEqual({
      categoria: CategoriaTemplate.MARKETING,
      motivo: 'Categoria alterada pela Meta: UTILITY -> MARKETING',
      alerta: true,
    });
  });

  it('virar utilidade nao e alerta', () => {
    expect(
      categoria({ categoriaAnterior: 'MARKETING', categoriaNova: 'UTILITY' }),
    ).toMatchObject({ categoria: CategoriaTemplate.UTILITY, alerta: false });
  });

  it('aviso antecipado nao muda a categoria ainda', () => {
    const mudanca = categoria({
      categoriaNova: 'UTILITY',
      categoriaPrevista: 'MARKETING',
    });

    expect(mudanca?.categoria).toBeUndefined();
    expect(mudanca).toMatchObject({
      motivo: 'A Meta vai mudar a categoria para MARKETING em ate 24h',
      alerta: true,
    });
  });

  it('aviso igual a categoria atual e tratado como mudanca comum', () => {
    expect(
      categoria({ categoriaNova: 'MARKETING', categoriaPrevista: 'MARKETING' }),
    ).toMatchObject({ categoria: CategoriaTemplate.MARKETING });
  });

  it('categoria desconhecida nao muda nada', () => {
    expect(categoria({ categoriaNova: 'MARKETING_LITE' })).toBeUndefined();
  });
});
