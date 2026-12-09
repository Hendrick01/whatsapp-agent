import { ConfigService } from '@nestjs/config';
import { PublicoController } from './publico.controller';

function controller(ia = '', transcricao = ''): PublicoController {
  const valores: Record<string, unknown> = {
    privacidade: {
      operador: 'Sorriso Sistemas Ltda',
      documento: 'CNPJ 12.345.678/0001-90',
      contato: 'privacidade@sorriso.example',
      encarregado: 'Ana Souza',
    },
    lgpd: {
      retencaoLeadMeses: 18,
      retencaoPacienteMeses: 48,
      retencaoRecusaDias: 20,
    },
    ia: { url: ia },
    transcricao: { url: transcricao },
  };
  const config = {
    getOrThrow: (chave: string) => valores[chave],
  } as unknown as ConfigService;

  return new PublicoController(config);
}

describe('PublicoController (Lote 4)', () => {
  it('monta a politica com o operador e os prazos configurados', () => {
    const html = controller().privacidade();

    expect(html).toContain('Sorriso Sistemas Ltda');
    expect(html).toContain('até 18 meses');
    expect(html).toContain('até 48 meses');
    expect(html).not.toContain('assistente automatizado');
  });

  it('cita o assistente quando o servidor de IA esta configurado', () => {
    const html = controller(
      'http://10.8.0.2:8000/v1/chat/completions',
    ).privacidade();

    expect(html).toContain('assistente automatizado');
    expect(html).not.toContain('transcrição');
  });

  it('pagina de exclusao usa o prazo da recusa', () => {
    expect(controller().exclusao()).toContain(
      'anonimizado automaticamente em 20 dias',
    );
  });
});
