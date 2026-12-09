/**
 * Conferencia da configuracao na Meta (Lote 1), so leitura.
 *
 *   npm run meta:conferir -w @whatsapp-agent/api
 *   docker compose exec api npm run meta:conferir -w @whatsapp-agent/api
 *
 * Confere, para cada clinica ativa com numero da Meta (ou, sem banco, para os
 * ids do ambiente): token, numero, WABA e moeda, se o numero pertence a WABA,
 * se ha app inscrito no webhook e se os templates do painel existem na Meta
 * com o mesmo status. Nao muda nada na Meta nem no banco.
 *
 * Usa o token de cada empresa quando ela tem um (Lote 8) e, sem ele, o
 * META_ACCESS_TOKEN da plataforma; nenhum dos dois e impresso. META_GRAPH_URL
 * troca a raiz da Graph API, so para teste. Sai com codigo 1 se algum item der
 * erro.
 */
import { PrismaClient } from '@prisma/client';
import { abrir } from './cripto';
import {
  conferirMeta,
  ItemDaConferencia,
  Nivel,
  TemplateLocal,
} from '../src/whatsapp/conferencia-meta';

interface Alvo {
  rotulo: string;
  phoneNumberId: string;
  wabaId: string;
  templatesLocais?: TemplateLocal[];
  /** Token so desta empresa (Lote 8), ja decifrado. */
  tokenProprio?: string | null;
}

const MARCA: Record<Nivel, string> = {
  ok: '  ok    ',
  info: '  info  ',
  aviso: '  AVISO ',
  erro: '  ERRO  ',
};

/** Clinicas ativas com numero e WABA; sem banco, volta lista vazia. */
async function alvosDoBanco(): Promise<Alvo[]> {
  if (!process.env.DATABASE_URL) return [];

  const prisma = new PrismaClient();

  try {
    const clinicas = await prisma.clinica.findMany({
      where: {
        ativa: true,
        metaPhoneNumberId: { not: null },
        metaWabaId: { not: null },
      },
      select: {
        nome: true,
        metaPhoneNumberId: true,
        metaWabaId: true,
        metaAccessToken: true,
        templates: {
          select: {
            nome: true,
            metaTemplateName: true,
            idioma: true,
            status: true,
          },
        },
      },
      orderBy: { nome: 'asc' },
    });

    return clinicas.map((clinica) => ({
      rotulo: clinica.nome,
      phoneNumberId: clinica.metaPhoneNumberId ?? '',
      wabaId: clinica.metaWabaId ?? '',
      // O cliente cru nao decifra: o token chega cifrado e e aberto aqui.
      tokenProprio: abrir(clinica.metaAccessToken),
      templatesLocais: clinica.templates.map((template) => ({
        nome: template.metaTemplateName ?? template.nome,
        idioma: template.idioma,
        status: template.status,
      })),
    }));
  } catch (erro) {
    console.warn(
      `(banco indisponivel, confiro so os ids do ambiente: ${erro instanceof Error ? erro.message.split('\n')[0] : String(erro)})`,
    );
    return [];
  } finally {
    await prisma.$disconnect();
  }
}

async function main(): Promise<void> {
  const token = process.env.META_ACCESS_TOKEN ?? '';
  const alvos = await alvosDoBanco();
  const doAmbiente = {
    phoneNumberId: process.env.META_PHONE_NUMBER_ID ?? '',
    wabaId: process.env.META_WABA_ID ?? '',
  };

  // O par do ambiente entra quando nenhuma empresa usa o mesmo numero: e o
  // que o seed grava na primeira empresa.
  if (
    (doAmbiente.phoneNumberId || doAmbiente.wabaId) &&
    !alvos.some((alvo) => alvo.phoneNumberId === doAmbiente.phoneNumberId)
  ) {
    alvos.push({ rotulo: 'ids do ambiente (META_*)', ...doAmbiente });
  }

  console.log('Conferencia da Meta (somente leitura)');

  if (alvos.length === 0) {
    console.log(
      `${MARCA.erro}nada para conferir: nenhuma clinica com numero da Meta e META_PHONE_NUMBER_ID / META_WABA_ID vazios`,
    );
    process.exitCode = 1;
    return;
  }

  let erros = 0;

  for (const alvo of alvos) {
    console.log(
      `\n== ${alvo.rotulo} (numero ${alvo.phoneNumberId || '?'}, WABA ${alvo.wabaId || '?'}, ${alvo.tokenProprio ? 'token da empresa' : 'token da plataforma'})`,
    );

    const itens: ItemDaConferencia[] = await conferirMeta({
      token: alvo.tokenProprio || token,
      phoneNumberId: alvo.phoneNumberId,
      wabaId: alvo.wabaId,
      templatesLocais: alvo.templatesLocais,
      graphUrl: process.env.META_GRAPH_URL || undefined,
      buscar: fetch,
    });

    for (const item of itens) {
      console.log(`${MARCA[item.nivel]}${item.texto}`);
      if (item.nivel === 'erro') erros += 1;
    }
  }

  console.log(
    erros === 0
      ? '\nNenhum erro. Revise os avisos, se houver.'
      : `\n${erros} erro(s). Corrija antes de colocar a clinica no ar.`,
  );

  if (erros > 0) process.exitCode = 1;
}

main().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exitCode = 1;
});
