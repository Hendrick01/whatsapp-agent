/**
 * Planilha que chega como arquivo (upload da Plataforma ou o comando no
 * servidor), antes de virar texto para `lerCsv` (Lote 10).
 */
import { BadRequestException } from '@nestjs/common';
import { decodificar } from './csv';

/** Teto de cada planilha enviada pela Plataforma. */
export const TAMANHO_MAXIMO_DA_PLANILHA = 20 * 1024 * 1024;

/** .xlsx e .ods sao zip; o .xls antigo e um arquivo OLE. Nenhum e CSV. */
const ASSINATURAS_DO_EXCEL = [
  [0x50, 0x4b, 0x03, 0x04],
  [0xd0, 0xcf, 0x11, 0xe0],
];

export type QualPlanilha = 'clientes' | 'historico';

const NOME: Record<QualPlanilha, string> = {
  clientes: 'clientes',
  historico: 'histórico',
};

/**
 * O texto da planilha, ou `undefined` quando ela nao veio. O arquivo salvo
 * no formato do Excel e recusado com o caminho para salvar como CSV: ler o
 * zip como texto daria so lixo.
 */
export function textoDaPlanilha(
  bytes: Uint8Array | undefined,
  qual: QualPlanilha,
): string | undefined {
  if (!bytes) return undefined;

  const doExcel = ASSINATURAS_DO_EXCEL.some((assinatura) =>
    assinatura.every((byte, posicao) => bytes[posicao] === byte),
  );

  if (doExcel) {
    throw new BadRequestException(
      `A planilha de ${NOME[qual]} está no formato do Excel. No Excel, use Arquivo > Salvar como > "CSV UTF-8" e envie esse arquivo`,
    );
  }

  return decodificar(bytes);
}
