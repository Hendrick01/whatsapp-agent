import {
  BadRequestException,
  ForbiddenException,
  ValidationPipe,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { FERIADOS_PADRAO } from '../atendimento/feriados';
import { HORARIO_PADRAO } from '../atendimento/horario';
import { UsuarioAutenticado } from '../auth/auth.types';
import { recursosPadrao } from '../recursos/recursos';
import { PrismaService } from '../prisma/prisma.service';
import { AtualizarClinicaDto } from './clinica.dto';
import { ClinicaService } from './clinica.service';

const CLINICA = 'clinica-1';

const admin: UsuarioAutenticado = {
  id: 'u1',
  clinicaId: CLINICA,
  papel: PapelUsuario.ADMIN,
  email: 'admin@clinica.local',
};

const supervisor: UsuarioAutenticado = {
  ...admin,
  id: 'u2',
  papel: PapelUsuario.SUPERVISOR,
  email: 'supervisor@clinica.local',
};

const HORARIO_VALIDO = {
  '1': [
    { inicio: '08:00', fim: '12:00' },
    { inicio: '13:00', fim: '18:00' },
  ],
};

function clinicaFake(sobrescreve: Record<string, unknown> = {}) {
  return {
    id: CLINICA,
    nome: 'Clinica Modelo',
    fusoHorario: 'America/Sao_Paulo',
    horarioAtendimento: HORARIO_VALIDO,
    metaPhoneNumberId: '000000000000000',
    metaWabaId: '111111111111111',
    razaoSocial: null,
    documento: null,
    encarregadoNome: null,
    privacidadeContato: null,
    ...sobrescreve,
  };
}

describe('ClinicaService (Fase 14.5)', () => {
  const clinica = { findUniqueOrThrow: jest.fn(), update: jest.fn() };
  const prisma = { clinica };

  const criar = () => new ClinicaService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
    clinica.findUniqueOrThrow.mockResolvedValue(clinicaFake());
    clinica.update.mockResolvedValue(clinicaFake());
  });

  describe('leitura', () => {
    it('devolve o horario configurado', async () => {
      const configuracao = await criar().configuracao(CLINICA);

      expect(configuracao.horarioAtendimento).toEqual(HORARIO_VALIDO);
      expect(configuracao.horarioPadrao).toBe(false);
    });

    it('avisa quando o que esta valendo e o padrao, nao uma escolha', async () => {
      // Armadilha conhecida desde a Fase 6: JSON vazio significa "nao
      // configurado" e o bot atende no horario padrao. A tela precisa mostrar
      // essa diferenca em vez de apresentar o padrao como decisao da clinica.
      clinica.findUniqueOrThrow.mockResolvedValue(
        clinicaFake({ horarioAtendimento: {} }),
      );

      const configuracao = await criar().configuracao(CLINICA);

      expect(configuracao.horarioPadrao).toBe(true);
      expect(configuracao.horarioAtendimento).toEqual(HORARIO_PADRAO);
    });
  });

  describe('horario', () => {
    it('aceita duas janelas no mesmo dia (intervalo de almoco)', async () => {
      await criar().atualizar(admin, { horarioAtendimento: HORARIO_VALIDO });

      expect(clinica.update).toHaveBeenCalled();
    });

    it('recusa fim antes do inicio', async () => {
      await expect(
        criar().atualizar(admin, {
          horarioAtendimento: { '1': [{ inicio: '18:00', fim: '08:00' }] },
        }),
      ).rejects.toThrow(/precisa ser depois do inicio/);
      expect(clinica.update).not.toHaveBeenCalled();
    });

    it('recusa janelas sobrepostas, que seriam erro de digitacao', async () => {
      await expect(
        criar().atualizar(admin, {
          horarioAtendimento: {
            '1': [
              { inicio: '08:00', fim: '13:00' },
              { inicio: '12:00', fim: '18:00' },
            ],
          },
        }),
      ).rejects.toThrow(/se sobrepoem/);
    });

    it('recusa dia fora de 1..7', async () => {
      await expect(
        criar().atualizar(admin, {
          horarioAtendimento: { '8': [{ inicio: '08:00', fim: '12:00' }] },
        }),
      ).rejects.toThrow(/use 1 \(segunda\) a 7 \(domingo\)/);
    });

    it('recusa hora fora do formato HH:MM', async () => {
      await expect(
        criar().atualizar(admin, {
          horarioAtendimento: { '1': [{ inicio: '8h', fim: '18:00' }] },
        }),
      ).rejects.toThrow(/use HH:MM/);
    });

    it('recusa objeto vazio, que valeria como "nao configurado"', async () => {
      await expect(
        criar().atualizar(admin, { horarioAtendimento: {} }),
      ).rejects.toThrow(/pelo menos um dia/);
    });
  });

  describe('feriados (Lote 1)', () => {
    const FERIADOS = {
      nacionais: true,
      carnaval: true,
      corpusChristi: false,
      fechada: ['01-25', '2026-12-24'],
      abre: ['11-20'],
    };

    it('clinica que nunca configurou fecha nos nacionais e ve os proximos', async () => {
      clinica.findUniqueOrThrow.mockResolvedValue(
        clinicaFake({ feriados: null }),
      );

      const configuracao = await criar().configuracao(
        CLINICA,
        new Date('2026-12-08T15:00:00.000Z'),
      );

      expect(configuracao.feriados).toEqual(FERIADOS_PADRAO);
      expect(configuracao.proximosFeriados.slice(0, 2)).toEqual([
        { data: '2026-12-25', nome: 'Natal' },
        { data: '2027-01-01', nome: 'Confraternização Universal' },
      ]);
    });

    it('supervisor configura os feriados, que vao normalizados ao banco', async () => {
      await criar().atualizar(supervisor, {
        feriados: { ...FERIADOS, extra: 'ignorado' },
      });

      expect(clinica.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { feriados: FERIADOS } }),
      );
    });

    it('recusa data que nao existe, em vez de descartar calada', async () => {
      await expect(
        criar().atualizar(supervisor, {
          feriados: { ...FERIADOS, fechada: ['02-30'] },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(clinica.update).not.toHaveBeenCalled();
    });
  });

  describe('recursos por clinica (Lote 2)', () => {
    it('clinica que nunca configurou ve os padroes', async () => {
      const configuracao = await criar().configuracao(CLINICA);

      expect(configuracao.recursos).toEqual(recursosPadrao());
    });

    it('admin desliga uma chave sem mexer nas outras', async () => {
      clinica.findUniqueOrThrow.mockResolvedValue(
        clinicaFake({ recursos: { automacoes: true } }),
      );

      await criar().atualizar(admin, { recursos: { automacoes: false } });

      expect(clinica.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { recursos: { ...recursosPadrao(), automacoes: false } },
        }),
      );
    });

    it('supervisor nao liga nem desliga recurso', async () => {
      await expect(
        criar().atualizar(supervisor, { recursos: { automacoes: false } }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(clinica.update).not.toHaveBeenCalled();
    });

    it('recusa chave desconhecida e valor que nao e booleano', async () => {
      await expect(
        criar().atualizar(admin, { recursos: { teletransporte: true } }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        criar().atualizar(admin, { recursos: { automacoes: 'nao' } }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('fuso', () => {
    it('aceita fuso conhecido pelo runtime', async () => {
      await criar().atualizar(admin, { fusoHorario: 'America/Manaus' });

      expect(clinica.update).toHaveBeenCalled();
    });

    it('recusa fuso inexistente antes de o bot atender na hora errada', async () => {
      await expect(
        criar().atualizar(admin, { fusoHorario: 'America/Nao_Existe' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('permissoes', () => {
    it('supervisor ajusta o expediente', async () => {
      await criar().atualizar(supervisor, {
        horarioAtendimento: HORARIO_VALIDO,
      });

      expect(clinica.update).toHaveBeenCalled();
    });

    it('nem o admin troca os ids da Meta por aqui (Lote 8)', async () => {
      // Quem liga o WhatsApp e o operador, pela area Plataforma: com o admin
      // editando, uma empresa podia ligar o numero de outra.
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
      });

      for (const campo of ['metaPhoneNumberId', 'metaWabaId']) {
        await expect(
          pipe.transform(
            { [campo]: '999' },
            { type: 'body', metatype: AtualizarClinicaDto },
          ),
        ).rejects.toThrow(BadRequestException);
      }
    });
  });
  describe('quem responde pelos dados (Lote 11)', () => {
    it('empresa que nunca preencheu ve o que falta', async () => {
      const { controlador } = await criar().configuracao(CLINICA);

      expect(controlador).toEqual({
        razaoSocial: null,
        documento: null,
        encarregadoNome: null,
        contato: null,
        faltando: [
          'razão social',
          'CPF ou CNPJ',
          'encarregado',
          'contato para pedidos de dados',
        ],
      });
    });

    it('admin grava com o documento sem pontuacao e o contato aparado', async () => {
      await criar().atualizar(admin, {
        razaoSocial: ' Sorriso Centro Ltda ',
        documento: '12.abc.345/01de-35',
        encarregadoNome: 'Ana Souza',
        privacidadeContato: ' privacidade@sorriso.com.br ',
      });

      expect(clinica.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            razaoSocial: 'Sorriso Centro Ltda',
            documento: '12ABC34501DE35',
            encarregadoNome: 'Ana Souza',
            privacidadeContato: 'privacidade@sorriso.com.br',
          },
        }),
      );
    });

    it('texto vazio apaga o campo', async () => {
      await criar().atualizar(admin, { documento: '', encarregadoNome: '  ' });

      expect(clinica.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { documento: null, encarregadoNome: null },
        }),
      );
    });

    it('recusa CPF/CNPJ com digito errado e contato que nao e e-mail nem telefone', async () => {
      await expect(
        criar().atualizar(admin, { documento: '11.222.333/0001-82' }),
      ).rejects.toThrow('CPF ou CNPJ invalido: confira os digitos');
      await expect(
        criar().atualizar(admin, { privacidadeContato: 'fale com a Ana' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(clinica.update).not.toHaveBeenCalled();
    });

    it('supervisor nao muda quem responde pelos dados', async () => {
      await expect(
        criar().atualizar(supervisor, { razaoSocial: 'Outra Ltda' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(clinica.update).not.toHaveBeenCalled();
    });

    it('o DTO recusa texto longo demais', async () => {
      await expect(
        new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }).transform(
          { razaoSocial: 'x'.repeat(161) },
          { type: 'body', metatype: AtualizarClinicaDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  it('situacao diz a todos se a empresa esta lado a lado (Lote 10)', async () => {
    const desde = new Date('2026-12-01T12:00:00Z');
    clinica.findUniqueOrThrow.mockResolvedValue({ ladoALadoDesde: desde });

    await expect(criar().situacao(CLINICA)).resolves.toEqual({
      ladoALadoDesde: desde,
    });
    expect(clinica.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: CLINICA },
      select: { ladoALadoDesde: true },
    });
  });
});
