# Manual da recepção

Material de treino da recepção (Lote 3, item 26 do comparativo com o guia).

| Arquivo                                            | Para quê                                               |
| -------------------------------------------------- | ------------------------------------------------------ |
| [manual-da-recepcao.pdf](manual-da-recepcao.pdf)   | O manual para imprimir ou mandar à equipe (4 páginas). |
| [manual-da-recepcao.html](manual-da-recepcao.html) | Fonte do PDF: edite aqui.                              |
| [roteiro-do-video.md](roteiro-do-video.md)         | Roteiro do vídeo de 3 minutos, cena por cena.          |
| [gerar-pdf.mjs](gerar-pdf.mjs)                     | Refaz o PDF a partir do HTML com Edge ou Chrome.       |

Depois de mudar o HTML:

```
node docs/manual-da-recepcao/gerar-pdf.mjs
```

Os botões citados no manual e no vídeo têm o mesmo nome que no painel. Quando
um botão mudar de nome, mude aqui também e gere o PDF de novo.
