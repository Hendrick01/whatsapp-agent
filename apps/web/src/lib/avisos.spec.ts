import { describe, expect, it } from 'vitest';
import { decidirAviso } from './avisos';

const EU = 'usuario-1';
const OUTRO = 'usuario-2';

function mensagem(parcial: Record<string, unknown> = {}) {
  return {
    conversaId: 'conversa-1',
    clienteId: 'cliente-1',
    nome: 'Marina',
    telefone: '5511970000101',
    texto: 'Bom dia, queria um orçamento',
    tipoMensagem: 'TEXTO',
    statusConversa: 'AGUARDANDO',
    atendenteId: null,
    novoCliente: true,
    ...parcial,
  };
}

describe('decidirAviso (ETP13)', () => {
  it('avisa a equipe quando um paciente novo entra na fila', () => {
    const aviso = decidirAviso('atendimento:mensagem', mensagem(), EU);

    expect(aviso).toMatchObject({
      tipo: 'FILA',
      titulo: 'Novo paciente na fila',
      conversaId: 'conversa-1',
    });
    expect(aviso?.corpo).toContain('Marina');
  });

  it('nao avisa enquanto o bot faz a triagem', () => {
    const aviso = decidirAviso(
      'atendimento:mensagem',
      mensagem({ statusConversa: 'BOT' }),
      EU,
    );

    expect(aviso).toBeNull();
  });

  it('avisa quando a mensagem chega numa conversa minha', () => {
    const aviso = decidirAviso(
      'atendimento:mensagem',
      mensagem({ statusConversa: 'EM_ATENDIMENTO', atendenteId: EU }),
      EU,
    );

    expect(aviso).toMatchObject({
      tipo: 'MINHA_CONVERSA',
      titulo: 'Nova mensagem de Marina',
      corpo: 'Bom dia, queria um orçamento',
    });
  });

  it('fica quieto na conversa que e de outro atendente', () => {
    const aviso = decidirAviso(
      'atendimento:mensagem',
      mensagem({ statusConversa: 'EM_ATENDIMENTO', atendenteId: OUTRO }),
      EU,
    );

    expect(aviso).toBeNull();
  });

  it('descreve a mensagem quando ela nao tem texto', () => {
    const aviso = decidirAviso(
      'atendimento:mensagem',
      mensagem({ texto: null, tipoMensagem: 'AUDIO' }),
      EU,
    );

    expect(aviso?.corpo).toContain('Enviou um áudio');
  });

  it('corta texto longo em vez de estourar a notificacao', () => {
    const aviso = decidirAviso(
      'atendimento:mensagem',
      mensagem({ statusConversa: 'EM_ATENDIMENTO', atendenteId: EU, texto: 'a'.repeat(400) }),
      EU,
    );

    expect(aviso?.corpo.length).toBeLessThanOrEqual(120);
    expect(aviso?.corpo.endsWith('…')).toBe(true);
  });

  it('cai para o telefone quando o paciente ainda nao tem nome', () => {
    const aviso = decidirAviso(
      'atendimento:mensagem',
      mensagem({ nome: null }),
      EU,
    );

    expect(aviso?.corpo).toContain('5511970000101');
  });

  it('avisa quando uma conversa volta para a fila por inatividade', () => {
    const aviso = decidirAviso(
      'fila:conversa-liberada',
      { conversaId: 'conversa-9', nome: 'João', motivo: 'inatividade' },
      EU,
    );

    expect(aviso).toMatchObject({ tipo: 'FILA', conversaId: 'conversa-9' });
    expect(aviso?.corpo).toContain('João');
  });

  it('avisa a transferencia so para quem recebeu a conversa', () => {
    const paraMim = decidirAviso(
      'fila:conversa-transferida',
      { conversaId: 'c1', deAtendenteId: OUTRO, paraAtendenteId: EU },
      EU,
    );
    const paraOutro = decidirAviso(
      'fila:conversa-transferida',
      { conversaId: 'c1', deAtendenteId: EU, paraAtendenteId: OUTRO },
      EU,
    );

    expect(paraMim).toMatchObject({ tipo: 'TRANSFERIDA' });
    expect(paraOutro).toBeNull();
  });

  it('transforma o alerta da automacao em aviso (ETP14)', () => {
    const aviso = decidirAviso(
      'automacao:alerta',
      {
        regra: 'AVISO_SEM_RESPOSTA',
        conversaId: 'c2',
        paciente: 'Marina',
        esperaMin: 12,
      },
      EU,
    );

    expect(aviso).toMatchObject({ tipo: 'ALERTA' });
    expect(aviso?.corpo).toContain('12 minutos');
  });

  it('orcamento para retomar avisa a equipe toda (Lote 2)', () => {
    const aviso = decidirAviso(
      'automacao:alerta',
      {
        regra: 'RETOMAR_ORCAMENTO',
        conversaId: 'c3',
        clienteId: 'cliente-9',
        paciente: 'Joana',
      },
      EU,
      'ATENDENTE',
    );

    expect(aviso).toMatchObject({
      tipo: 'ALERTA',
      titulo: 'Orçamento para retomar hoje',
      conversaId: 'c3',
      tag: 'orcamento:cliente-9',
    });
    expect(aviso?.corpo).toContain('Joana');
  });

  it('segundo degrau do alerta so chega a supervisao (Lote 2)', () => {
    const alerta = {
      regra: 'AVISO_SUPERVISAO',
      conversaId: 'c2',
      paciente: 'Marina',
      esperaMin: 31,
    };

    expect(
      decidirAviso('automacao:alerta', alerta, EU, 'ATENDENTE'),
    ).toBeNull();
    expect(decidirAviso('automacao:alerta', alerta, EU)).toBeNull();
    expect(
      decidirAviso('automacao:alerta', alerta, EU, 'SUPERVISOR'),
    ).toMatchObject({
      tipo: 'ALERTA',
      titulo: 'Supervisão: paciente ainda sem resposta',
    });
    expect(
      decidirAviso('automacao:alerta', alerta, EU, 'ADMIN'),
    ).not.toBeNull();
  });

  it('ignora evento desconhecido e payload invalido', () => {
    expect(decidirAviso('kanban:cartao-movido', {}, EU)).toBeNull();
    expect(decidirAviso('atendimento:mensagem', null, EU)).toBeNull();
    expect(decidirAviso('atendimento:mensagem', 'texto', EU)).toBeNull();
  });

  it('agrupa avisos da mesma conversa pela mesma tag', () => {
    const primeiro = decidirAviso(
      'atendimento:mensagem',
      mensagem({ statusConversa: 'EM_ATENDIMENTO', atendenteId: EU }),
      EU,
    );
    const segundo = decidirAviso(
      'atendimento:mensagem',
      mensagem({
        statusConversa: 'EM_ATENDIMENTO',
        atendenteId: EU,
        texto: 'outra',
      }),
      EU,
    );

    expect(primeiro?.tag).toBe(segundo?.tag);
  });
});
