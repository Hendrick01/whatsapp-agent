/**
 * Reprocessa eventos de webhook que ficaram pendentes (ETP5).
 *
 * Um evento `MENSAGEM_RECEBIDA` fica com `processado_em` nulo quando a
 * identificacao do lead falhou (banco fora do ar, bug) e o job esgotou as
 * tentativas do BullMQ, ou quando o evento foi ingerido por uma versao anterior
 * do sistema. Como o evento cru esta guardado, retomar nao depende do Redis.
 *
 *   docker compose exec api npm run reprocessa:pendentes -w @whatsapp-agent/api
 *   LIMITE=500 docker compose exec api npm run reprocessa:pendentes -w @whatsapp-agent/api
 */
import { NestFactory } from '@nestjs/core';
import { TipoEventoWebhook } from '@prisma/client';
import { EntradaService } from '../src/atendimento/entrada.service';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { eventoDoEnvelope } from '../src/whatsapp/payload';

const LIMITE = Number(process.env.LIMITE ?? 100);

async function main(): Promise<number> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    const prisma = app.get(PrismaService);
    const entrada = app.get(EntradaService);

    const pendentes = await prisma.webhookEvento.findMany({
      where: {
        tipo: TipoEventoWebhook.MENSAGEM_RECEBIDA,
        processadoEm: null,
      },
      orderBy: { recebidoEm: 'asc' },
      take: LIMITE,
    });

    if (pendentes.length === 0) {
      console.log('Nenhum evento pendente.');
      return 0;
    }

    console.log(`${pendentes.length} evento(s) pendente(s).\n`);

    let processados = 0;
    let duplicados = 0;
    let falhas = 0;

    for (const registro of pendentes) {
      const evento = eventoDoEnvelope(registro.payload);

      if (!evento || evento.tipo !== 'MENSAGEM_RECEBIDA') {
        falhas += 1;
        console.error(
          `  FALHA ${registro.chaveDedup}: payload nao reconstroi uma mensagem`,
        );

        await prisma.webhookEvento.update({
          where: { id: registro.id },
          data: { erro: 'payload nao reconstroi uma mensagem recebida' },
        });
        continue;
      }

      try {
        const { identificacao: resultado, triagem } =
          await entrada.processarMensagem(
            registro.clinicaId,
            evento,
            registro.id,
          );

        if (resultado.duplicada) {
          duplicados += 1;
          console.log(
            `  ok   ${registro.chaveDedup}: mensagem ja existia (conversa ${resultado.conversaId})`,
          );
        } else {
          processados += 1;
          console.log(
            `  ok   ${registro.chaveDedup}: conversa ${resultado.conversaId}` +
              (triagem ? ` (triagem: ${triagem.acao})` : ''),
          );
        }
      } catch (erro) {
        falhas += 1;
        const motivo = erro instanceof Error ? erro.message : String(erro);
        console.error(`  FALHA ${registro.chaveDedup}: ${motivo}`);
      }
    }

    console.log(
      `\n${processados} processado(s), ${duplicados} ja existente(s), ${falhas} com falha.`,
    );

    return falhas === 0 ? 0 : 1;
  } finally {
    await app.close();
  }
}

main()
  .then((codigo) => process.exit(codigo))
  .catch((erro) => {
    console.error(erro);
    process.exit(1);
  });
