import { corsOriginsFromEnv, parseCorsOrigins } from './cors';

describe('parseCorsOrigins', () => {
  it('separa e limpa a lista de origens', () => {
    expect(parseCorsOrigins('http://a.com, http://b.com ,')).toEqual([
      'http://a.com',
      'http://b.com',
    ]);
  });

  it('devolve lista vazia para uma string vazia', () => {
    expect(parseCorsOrigins('')).toEqual([]);
  });
});

describe('corsOriginsFromEnv', () => {
  const original = process.env.CORS_ORIGINS;

  afterEach(() => {
    process.env.CORS_ORIGINS = original;
  });

  it('cai no default do painel quando a variavel nao esta definida', () => {
    delete process.env.CORS_ORIGINS;
    expect(corsOriginsFromEnv()).toEqual(['http://localhost:5173']);
  });

  it('respeita a variavel de ambiente', () => {
    process.env.CORS_ORIGINS = 'https://painel.clinica.com';
    expect(corsOriginsFromEnv()).toEqual(['https://painel.clinica.com']);
  });
});
