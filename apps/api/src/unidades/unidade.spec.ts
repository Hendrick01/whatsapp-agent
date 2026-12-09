import {
  codigoNoTexto,
  distanciaEmKm,
  idDaLinha,
  kmLegivel,
  maisPerto,
  normalizarCodigo,
  problemaNoCodigo,
  problemaNoEndereco,
  problemaNoNome,
  problemaNoPonto,
  unidadeDaLinha,
} from './unidade';

describe('regras da unidade (Lote 5)', () => {
  it('normaliza o codigo para caber no texto do link', () => {
    expect(normalizarCodigo('  Zona Sul! ')).toBe('zona-sul');
    expect(normalizarCodigo('São José')).toBe('sao-jose');
    expect(normalizarCodigo('--Centro--')).toBe('centro');
  });

  it('confere o tamanho do codigo, do nome e do endereco', () => {
    expect(problemaNoCodigo('c')).toMatch(/de 2 a 20/);
    expect(problemaNoCodigo('centro')).toBeNull();
    expect(problemaNoNome('')).toMatch(/nome/);
    expect(problemaNoNome('x'.repeat(25))).toMatch(/24 caracteres/);
    expect(problemaNoNome('Unidade Centro')).toBeNull();
    expect(problemaNoEndereco('x'.repeat(73))).toMatch(/72 caracteres/);
  });

  it('latitude e longitude andam juntas e dentro da faixa', () => {
    expect(problemaNoPonto(null, null)).toBeNull();
    expect(problemaNoPonto(-23.5, -46.6)).toBeNull();
    expect(problemaNoPonto(-23.5, null)).toMatch(/juntas/);
    expect(problemaNoPonto(91, 0)).toMatch(/Latitude/);
    expect(problemaNoPonto(0, -181)).toMatch(/Longitude/);
  });

  it('mede a distancia em linha reta', () => {
    // Praca da Se ate a Avenida Paulista (MASP): uns 2,6 km.
    const km = distanciaEmKm(
      { latitude: -23.5505, longitude: -46.6333 },
      { latitude: -23.5614, longitude: -46.6559 },
    );
    expect(km).toBeGreaterThan(2.4);
    expect(km).toBeLessThan(2.8);
  });

  it('escolhe a mais perto e ignora unidade sem ponto no mapa', () => {
    const unidades = [
      { nome: 'Sem mapa', latitude: null, longitude: null },
      { nome: 'Centro', latitude: -23.5505, longitude: -46.6333 },
      { nome: 'Santo Amaro', latitude: -23.6543, longitude: -46.7101 },
    ];

    const perto = maisPerto(unidades, {
      latitude: -23.6466,
      longitude: -46.7005,
    });

    expect(perto?.unidade.nome).toBe('Santo Amaro');
    expect(perto?.km).toBeLessThan(2);
    expect(maisPerto([unidades[0]], { latitude: 0, longitude: 0 })).toBeNull();
  });

  it('a linha da lista leva o id da unidade e so ele volta', () => {
    expect(unidadeDaLinha(idDaLinha('abc'))).toBe('abc');
    expect(unidadeDaLinha('trat_implante')).toBeUndefined();
    expect(unidadeDaLinha(undefined)).toBeUndefined();
  });

  it('distancia legivel: uma casa perto, inteiro longe', () => {
    expect(kmLegivel(0.26)).toBe('0,3');
    expect(kmLegivel(2.649)).toBe('2,6');
    expect(kmLegivel(14.6)).toBe('15');
  });

  it('acha a marca do link da unidade no texto', () => {
    expect(codigoNoTexto('Olá! Quero atendimento. #zona-sul')).toBe('zona-sul');
    expect(codigoNoTexto('#Centro, bom dia')).toBe('centro');
    expect(codigoNoTexto('Oi')).toBeUndefined();
    expect(codigoNoTexto(undefined)).toBeUndefined();
    // Cerquilha no meio da palavra nao e marca.
    expect(codigoNoTexto('apto#12')).toBeUndefined();
  });
});
