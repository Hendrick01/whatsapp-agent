import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { json } from 'express';

/** Rota do webhook ja com o prefixo global `api` (ver `main.ts`). */
export const ROTA_WEBHOOK = '/api/webhooks/whatsapp';

/**
 * Tamanho maximo do corpo de um webhook, segundo a documentacao da Meta
 * ("Payload size": ate 3 MB).
 */
export const LIMITE_CORPO_WEBHOOK = '3mb';

/**
 * Parser proprio do webhook, registrado antes do parser global do Nest.
 *
 * O parser global aceita 100 kB (padrao do Express). A Meta junta varios
 * eventos no mesmo POST e documenta corpo de ate 3 MB: acima de 100 kB o
 * Express responderia 413, a Meta repetiria o mesmo corpo por ate 7 dias e
 * depois desistiria, e as mensagens daquele lote nunca entrariam. Subir o
 * limite global resolveria, mas abriria 3 MB em todas as rotas, inclusive nas
 * que nao exigem login.
 *
 * Dois cuidados que o teste cobre:
 *   - o corpo cru precisa ficar em `rawBody`, que e o que a assinatura HMAC
 *     confere (`AssinaturaMetaGuard`);
 *   - a funcao devolvida **nao pode se chamar `jsonParser`**. O Nest so registra
 *     o parser global se nao houver nenhum middleware com esse nome na pilha; o
 *     `express.json()` cru tem esse nome, e registra-lo aqui deixaria todas as
 *     outras rotas sem corpo.
 */
export function parserDoWebhook(): RequestHandler {
  const parser = json({
    limit: LIMITE_CORPO_WEBHOOK,
    verify: (requisicao, _resposta, corpo) => {
      (requisicao as Request & { rawBody?: Buffer }).rawBody = corpo;
    },
  });

  return function corpoDoWebhook(
    requisicao: Request,
    resposta: Response,
    seguir: NextFunction,
  ): void {
    parser(requisicao, resposta, seguir);
  };
}
