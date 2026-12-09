-- AlterTable
ALTER TABLE "conhecimentos" ADD COLUMN     "responde_sozinha" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "sugestoes_do_assistente" ADD COLUMN     "conhecimento_usado_id" UUID;

-- AddForeignKey
ALTER TABLE "sugestoes_do_assistente" ADD CONSTRAINT "sugestoes_do_assistente_conhecimento_usado_id_fkey" FOREIGN KEY ("conhecimento_usado_id") REFERENCES "conhecimentos"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Lote 6: os quatro fatos fixos do Lote 3 viram conhecimentos liberados para
-- responder sozinhos, com as palavras que o cliente costuma usar. Fato em
-- branco nao vira nada. O JSON da clinica fica como esta; o codigo passa a
-- ignorar "fatos".
INSERT INTO "conhecimentos" (
    "id", "clinica_id", "tipo", "titulo", "conteudo", "palavras_chave",
    "ativo", "origem", "responde_sozinha", "criado_em", "atualizado_em"
)
SELECT
    gen_random_uuid(),
    c."id",
    f."tipo"::"TipoDeConhecimento",
    f."titulo",
    left(btrim(c."assistente" -> 'fatos' ->> f."chave"), 1500),
    f."palavras",
    true,
    'FATO_ANTIGO'::"OrigemDoConhecimento",
    char_length(btrim(c."assistente" -> 'fatos' ->> f."chave")) <= 600,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "clinicas" c
CROSS JOIN (
    VALUES
        ('endereco', 'OUTRO', 'Endereço e como chegar',
         ARRAY['endereco', 'localizacao', 'chegar', 'estacionamento', 'rua', 'mapa']),
        ('horario', 'OUTRO', 'Horário de funcionamento',
         ARRAY['horario', 'hora', 'abre', 'fecha', 'funcionamento', 'sabado', 'domingo', 'feriado']),
        ('convenios', 'POLITICA', 'Convênios aceitos',
         ARRAY['convenio', 'plano', 'particular']),
        ('pagamento', 'POLITICA', 'Formas de pagamento',
         ARRAY['pagamento', 'pagar', 'cartao', 'pix', 'parcelar', 'boleto', 'dinheiro', 'debito', 'credito'])
) AS f("chave", "tipo", "titulo", "palavras")
WHERE jsonb_typeof(c."assistente" -> 'fatos') = 'object'
  AND jsonb_typeof(c."assistente" -> 'fatos' -> f."chave") = 'string'
  AND btrim(c."assistente" -> 'fatos' ->> f."chave") <> '';
