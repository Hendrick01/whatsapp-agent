import {
  aplicarEscopoDeClinica,
  ehModeloPorClinica,
  ErroDeEscopoDeClinica,
} from './tenant';

const CLINICA = 'clinica-a';
const OUTRA = 'clinica-b';

describe('escopo por clinica', () => {
  it('reconhece os modelos com clinica_id e ignora os demais', () => {
    expect(ehModeloPorClinica('Cliente')).toBe(true);
    expect(ehModeloPorClinica('Mensagem')).toBe(true);
    expect(ehModeloPorClinica('ClienteTag')).toBe(true);
    expect(ehModeloPorClinica('WebhookEvento')).toBe(true);
    // Clinica e chaveada pelo proprio id; RefreshToken pende do usuario.
    expect(ehModeloPorClinica('Clinica')).toBe(false);
    expect(ehModeloPorClinica('RefreshToken')).toBe(false);
    expect(ehModeloPorClinica(undefined)).toBe(false);
  });

  it('adiciona o filtro da clinica nas leituras', () => {
    const args = aplicarEscopoDeClinica(
      'findMany',
      { where: { statusFunil: 'NOVO_LEAD' } },
      CLINICA,
    );

    expect(args).toEqual({
      where: { statusFunil: 'NOVO_LEAD', AND: [{ clinicaId: CLINICA }] },
    });
  });

  it('filtra tambem quando a operacao vem sem where', () => {
    expect(aplicarEscopoDeClinica('count', undefined, CLINICA)).toEqual({
      where: { AND: [{ clinicaId: CLINICA }] },
    });
  });

  it('preserva o AND que o chamador ja tinha escrito', () => {
    const args = aplicarEscopoDeClinica(
      'findFirst',
      { where: { AND: [{ ativo: true }] } },
      CLINICA,
    );

    expect(args.where).toEqual({
      AND: [{ ativo: true }, { clinicaId: CLINICA }],
    });
  });

  it('escopa findUnique, update, delete e upsert', () => {
    for (const operacao of ['findUnique', 'update', 'delete', 'upsert']) {
      const args = aplicarEscopoDeClinica(
        operacao,
        { where: { id: 'x' }, data: {}, create: {}, update: {} },
        CLINICA,
      );

      expect(args.where).toEqual({ id: 'x', AND: [{ clinicaId: CLINICA }] });
    }
  });

  it('injeta o clinicaId no create', () => {
    const args = aplicarEscopoDeClinica(
      'create',
      { data: { telefone: '5511999999999' } },
      CLINICA,
    );

    expect(args.data).toEqual({
      telefone: '5511999999999',
      clinicaId: CLINICA,
    });
  });

  it('injeta o clinicaId em cada item do createMany', () => {
    const args = aplicarEscopoDeClinica(
      'createMany',
      { data: [{ nome: 'a' }, { nome: 'b' }] },
      CLINICA,
    );

    expect(args.data).toEqual([
      { nome: 'a', clinicaId: CLINICA },
      { nome: 'b', clinicaId: CLINICA },
    ]);
  });

  it('injeta o clinicaId no create do upsert', () => {
    const args = aplicarEscopoDeClinica(
      'upsert',
      { where: { id: 'x' }, create: { nome: 'a' }, update: { nome: 'b' } },
      CLINICA,
    );

    expect(args.create).toEqual({ nome: 'a', clinicaId: CLINICA });
    expect(args.update).toEqual({ nome: 'b' });
  });

  it('recusa create com clinicaId de outra clinica', () => {
    expect(() =>
      aplicarEscopoDeClinica('create', { data: { clinicaId: OUTRA } }, CLINICA),
    ).toThrow(ErroDeEscopoDeClinica);
  });

  it('recusa create que usa a relacao clinica em vez do campo', () => {
    expect(() =>
      aplicarEscopoDeClinica(
        'create',
        { data: { clinica: { connect: { id: CLINICA } } } },
        CLINICA,
      ),
    ).toThrow(ErroDeEscopoDeClinica);
  });

  it('recusa update que tenta mover o registro para outra clinica', () => {
    expect(() =>
      aplicarEscopoDeClinica(
        'update',
        { where: { id: 'x' }, data: { clinicaId: OUTRA } },
        CLINICA,
      ),
    ).toThrow(ErroDeEscopoDeClinica);

    expect(() =>
      aplicarEscopoDeClinica(
        'update',
        { where: { id: 'x' }, data: { clinicaId: { set: OUTRA } } },
        CLINICA,
      ),
    ).toThrow(ErroDeEscopoDeClinica);
  });

  it('aceita update que repete o clinicaId da propria clinica', () => {
    const args = aplicarEscopoDeClinica(
      'update',
      { where: { id: 'x' }, data: { clinicaId: CLINICA, nome: 'a' } },
      CLINICA,
    );

    expect(args.data).toEqual({ clinicaId: CLINICA, nome: 'a' });
  });

  it('nao mexe no where de operacoes que nao filtram', () => {
    const args = aplicarEscopoDeClinica(
      'createMany',
      { data: [{ nome: 'a' }] },
      CLINICA,
    );

    expect(args.where).toBeUndefined();
  });
});
