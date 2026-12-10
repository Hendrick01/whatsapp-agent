# Vindo de outra plataforma (Lote 10)

Para a empresa que já atende no WhatsApp por outro sistema (Kommo, RD
Station, um CRM, uma planilha) e vai passar a atender por este. A troca tem
três partes: trazer os dados, deixar os dois sistemas lado a lado por alguns
dias e virar.

1. Exportar da plataforma anterior os clientes e, se ela deixar, as conversas.
2. Importar aqui, simulando antes.
3. Ligar o lado a lado e ligar o número aqui.
4. Testar se as mensagens chegam aqui.
5. Com a equipe pronta, desligar a plataforma anterior e o lado a lado.

## O que a Meta diz (consultado em 09/12/2026)

- **Modelo novo de contas.** Desde 23/09/2026 (e para todas as empresas até
  meados de outubro de 2026), a antiga WABA virou duas contas: a **conta do
  WhatsApp**, com os números, que é sempre da empresa e pode ser compartilhada
  com mais de um parceiro ou integração direta; e a **conta de mensagens**,
  com os modelos (templates), a cobrança e as assinaturas de webhook. Cada
  parceiro tem a própria conta de mensagens.
  ([Account model evolution](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution/))
- **Não existe mais "migrar o número".** No modelo novo, passar o número de
  um provedor para outro não é suportado; o caminho é compartilhar a conta do
  WhatsApp com o sistema novo. O número não se move, as conversas não param,
  e nome de exibição, qualidade e limite de envio ficam como estão.
  ([Migrar número via Embedded Signup](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/support/migrating-phone-numbers-among-solution-partners-via-embedded-signup/),
  [migração programática](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/support/migrating-phone-numbers-among-solution-partners-programmatically/))
- **Os modelos de mensagem não vêm junto.** Ficam na conta de mensagens de
  cada parceiro. A Meta só duplica modelos no fluxo de saída de uma
  Multi-Partner Solution, e só os aprovados.
  ([Migrar clientes de uma solução](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/support/migrating-customers-off-solutions-via-meta-business-suite/))
  Aqui, aprove os seus: veja "Templates da Meta" no README.
- **A conversa antiga não vem pela Cloud API.** Por isso a importação por
  planilha. A exceção é a coexistência com o app WhatsApp Business: quem
  atende pelo app do celular pode ligar o número à Cloud API, continuar no
  app e sincronizar até 6 meses de conversa. Mas essa entrada só é feita por
  Solution Partner ou Tech Provider com Embedded Signup, o que este sistema
  não é; os webhooks `history` e `smb_message_echoes` não são tratados aqui.
  ([Onboard WhatsApp Business app users](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/))
- **O que a Meta não diz:** se, com a conta do WhatsApp compartilhada com dois
  sistemas, os dois recebem as mensagens que chegam. Para chamadas de voz ela
  diz que todos os apps assinados recebem
  ([FAQ de chamadas](https://developers.facebook.com/documentation/business-messaging/whatsapp/calling/faq/));
  para mensagens, não encontramos a afirmação. Por isso o passo 5 testa antes
  de contar com isso.

## 1. Antes de tudo

- **Exporte da plataforma anterior** os clientes (com etiquetas, etapa do
  funil e datas, se houver) e, se ela deixar, o histórico das conversas.
- **LGPD: tire das planilhas quem pediu exclusão.** Quem foi anonimizado aqui
  não é reconhecido pelo telefone, que já não é guardado; uma planilha velha
  traria a pessoa de volta como cliente novo.
- **O consentimento não é importado.** O aceite dado lá foi para lá. Quem vier
  importado passa pelo bot no primeiro contato, e o bot pede o aceite.
- **Quem passou do prazo de guarda fica de fora.** Cliente novo cujo último
  contato (coluna "último contato" ou a última mensagem do histórico) é mais
  antigo que `RETENCAO_LEAD_MESES` não entra, nem as mensagens dele: a
  retenção da LGPD o apagaria no dia seguinte.

## 2. As planilhas

CSV salvo pelo Excel ("CSV" ou "CSV UTF-8"), com `;` ou `,`. Arquivo `.xlsx`
ou `.xls` é recusado com o caminho para salvar como CSV. Até 20 MB cada. Os
modelos estão em [`docs/importacao/`](importacao/) e na própria tela.

**Clientes** (`modelo-clientes.csv`). Só o telefone é obrigatório. A coluna é
achada pelo nome, sem ligar para maiúscula, acento ou ordem; coluna que não é
nenhuma destas é ignorada (a simulação diz quais).

| Coluna | Também aceita | Como entra |
| --- | --- | --- |
| Telefone | Celular, WhatsApp, Fone, Número | Com ou sem máscara, com ou sem 55, com ou sem o nono dígito. Estrangeiro só com `+` ou `00`. |
| Nome | Nome completo, Cliente | Cifrado, como qualquer nome. |
| E-mail | Email | E-mail inválido vira aviso e fica de fora. |
| Cidade | Município | |
| Etiquetas | Tags, Marcadores | Separadas por `,` `;` ou `\|`. Etiqueta que não existe é criada. |
| Etapa | Status, Funil | Novo lead, Em atendimento, Orçamento, Agendado, Concluído (ou Atendido), Faltou, Perdido. Outra vira aviso e fica Novo lead. |
| Cliente desde | Criado em, Data de cadastro | Data do cadastro. |
| Último contato | Última mensagem, Última conversa | Segura a retenção da LGPD a partir daí. |
| Observações | Obs, Notas, Anotações | |

**Histórico** (`modelo-historico.csv`). As quatro colunas são obrigatórias.

| Coluna | Também aceita | Como entra |
| --- | --- | --- |
| Telefone | Celular, WhatsApp | Como na de clientes. |
| Data | Data e hora, Quando, Enviada em | `dd/mm/aaaa hh:mm` ou ISO (`2026-12-02T10:00-03:00`). Sem fuso, vale o da empresa. |
| De | Remetente, Quem enviou, Autor | `Cliente` (ou Contato, Paciente, Lead, Recebida, Entrada, In) para o que o cliente mandou. `Empresa`, `Equipe`, `Atendente` ou `Enviada` para o que a empresa mandou sem dizer quem; qualquer outro valor é o nome de quem respondeu. |
| Texto | Mensagem, Conteúdo | Até 4096 caracteres. Só texto: anexos não vêm. |

Telefone que só aparece no histórico vira cliente só com o número. Mensagem
que já foi importada (mesmo cliente, instante, lado e texto) é pulada: dá
para importar o mesmo arquivo de novo, ou um mais novo que repete o antigo.

## 3. Importar

Na aba **Plataforma**, botão **Importar** na linha da empresa: diga de qual
plataforma os dados vieram, escolha a planilha de clientes, a do histórico
ou as duas e clique em **Simular**. A simulação não grava nada e mostra
quantos clientes entram, quantos já existem e ganham dados, quantos ficam de
fora pelo prazo, as etiquetas novas, as colunas ignoradas e as linhas com
problema, com o número da linha e o motivo. Confira e clique em **Importar**.

Pelo servidor, o mesmo:

```
npm run importar -w @whatsapp-agent/api -- --empresa <slug ou id> --origem "Kommo" \
  --clientes clientes.csv --historico conversas.csv --simular
```

Sem `--simular`, grava.

O que acontece com o que entra:

- **Cliente novo** entra com origem "Importado". Os que ficaram parados em
  Novo lead não enchem o Kanban: aparecem pela busca e voltam ao quadro
  quando conversarem. Não contam como lead recebido nas métricas.
- **Cliente que já existe** só ganha o que está em branco e as etiquetas que
  faltam. Nada que a equipe digitou é trocado, e a etapa do funil não muda.
- **Histórico** fica à parte, cifrado e só para leitura. Na conversa aparece
  "Ver antes da troca", com as 500 mensagens mais recentes. Não entra em
  métrica nem no uso e custo da Meta (Lote 9). Anonimizar o cliente pela
  LGPD apaga também o histórico importado.
- **Mensagem depois da troca** é reconhecida com ou sem o nono dígito: o
  cadastro importado com um formato passa a usar o que a Meta mandar.

**Desfazer.** A lista de importações da empresa oferece desfazer a mais
recente enquanto nenhum cliente que ela criou conversou, agendou ou foi
alterado aqui; quando não dá, diz por quê. Desfazer tira os clientes que ela
criou (com histórico e etiquetas), o histórico que ela pôs em quem já
existia, os campos e etiquetas que ela completou em quem não mudou depois, e
as etiquetas que ela criou e ficaram sem ninguém. Fica na trilha.

## 4. Ligar o lado a lado

Na Plataforma, **WhatsApp** da empresa, **Ligar lado a lado**, antes de ligar
o número. Enquanto estiver ligado:

- tudo o que chega é recebido, guardado e aparece no painel (as conversas
  novas em **Todas**, não na fila);
- o bot, a IA, as automações e os avisos não mandam nada;
- só sai o que a equipe enviar daqui;
- todo mundo da empresa vê um aviso no topo do painel.

## 5. Ligar o número aqui e testar

1. No Meta Business Suite da empresa, compartilhe a **conta do WhatsApp** (a
   do número) com o app deste sistema. Quem faz é o dono da empresa: o
   compartilhamento é dela.
2. Assine os webhooks na conta de mensagens deste sistema
   (`POST /<id da conta de mensagens>/subscribed_apps`) e confira a URL do
   webhook e o `META_APP_SECRET` (veja "Ingestão do webhook" no README).
3. Na Plataforma, **WhatsApp** da empresa: phone number ID, o ID da conta de
   mensagens no campo WABA ID e o token, se for próprio. Salve e clique em
   **Conferir na Meta**.
4. **Teste.** De um celular qualquer, mande uma mensagem para o número.
   - Apareceu aqui (Conversas > Todas) **e** na plataforma anterior: o lado
     a lado funciona. Siga para o passo 6.
   - Apareceu **só aqui**: a outra parou de receber, então não há lado a
     lado. Vá direto ao passo 7, para ninguém ficar sem resposta.
   - **Não apareceu aqui:** o webhook não está chegando. Confira a
     assinatura do passo 2, a URL e o phone number ID.

## 6. Durante o lado a lado

- Combinem quem responde: a equipe pode responder daqui, mas a plataforma
  anterior continua respondendo no mesmo número.
- Aprove aqui os modelos de mensagem que as automações usam.
- Importe de novo o histórico, exportado agora: cobre os dias entre a
  primeira exportação e o lado a lado. O que já foi importado é pulado.

## 7. Virar

1. Na plataforma anterior, desligue o bot e as automações. No Meta Business
   Suite, tire dela o compartilhamento da conta do WhatsApp.
2. Aqui, **Desligar lado a lado**. O bot volta na próxima mensagem de cada
   cliente; para quem veio importado, começa pedindo o consentimento.
3. Desfazer a importação deixa de valer para quem já conversou aqui.

## 8. Conferir

`verifica:tenant` importa em duas empresas no Postgres de verdade e confere
que cada uma só vê e só desfaz o que é dela, que nome e histórico ficam
cifrados no banco, que o desfazer tira o que a importação trouxe, e que ligar
o lado a lado tira a empresa das automações.

## Limites conhecidos

- **Exportação para o titular.** Este sistema não tem rota de exportação dos
  dados do titular (LGPD, art. 18). A anonimização inclui o histórico
  importado; a exportação, quando existir, precisa incluir também.
- **Coexistência com o app WhatsApp Business** não é suportada (veja acima).
- **Anexos** do histórico não vêm: só o texto.
- **Painel** mostra as 500 mensagens de antes da troca mais recentes de cada
  conversa; o resto fica guardado.
- **Desfazer** vale para uma importação por vez, da mais recente para trás.
