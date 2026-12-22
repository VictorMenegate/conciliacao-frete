# Conciliação de Frete

Confere a fatura da transportadora contra o contrato, linha por linha, e aponta o que contestar, com o motivo e a conta que prova.

![Conferência: a fatura em escala, a parte a contestar ampliada por motivo e a memória do cálculo de uma cobrança](docs/inicio.png)

A loja, as transportadoras, os pedidos e as faturas são fictícios. Não há integração com nenhuma transportadora: a fatura entra por CSV e a contestação sai como texto para copiar.

## O que faz

- **Conferência**: quanto foi cobrado, quanto está certo e quanto contestar. Cada cobrança abre a memória do cálculo: frete peso, excedente, ad valorem, GRIS, pedágio e mínimo.
- **Classificação** da divergência em peso, tabela, duplicado, sem pedido ou reentrega. Diferença pequena cai na tolerância da transportadora, e cobrança a menos aparece à parte.
- **Pista**: quando o valor cobrado bate com outra região ou outra vigência da tabela, diz qual.
- **Contestação em lote** com a carta pronta, agrupada por motivo; depois, a resposta item a item e os créditos recebidos.
- **Análise** por transportadora e UF: frete sobre venda, cobrado a mais e a dispersão do cotado contra o cobrado.
- **Tabelas** com vigência, regiões por faixa de CEP e faixas de peso, reajuste percentual e cálculo de um frete em todas as transportadoras.

![Contestação com resposta por item, crédito parcial e o texto](docs/contestacao.png)

## Como rodar

Precisa de Node 22.18 ou mais novo e pnpm.

```sh
pnpm install
pnpm build
pnpm start      # http://localhost:3000
```

Para desenvolver, `pnpm dev` abre a interface em http://localhost:5173 com a API na porta 3000. O banco é um arquivo SQLite (`app.db`), criado com dados de exemplo na primeira vez. Em “Importar fatura”, o botão “Usar exemplo” gera um arquivo com os pedidos ainda sem cobrança e alguns erros plantados.

### Demo no navegador

`pnpm build:demo` gera `dist-demo/`, uma página estática em que a mesma API roda dentro do navegador, sobre SQLite em WebAssembly. Recarregar a página volta aos dados de exemplo.

## Formato dos arquivos

A ordem das colunas não importa e o separador é detectado.

| Arquivo | Obrigatórias | Opcionais |
| --- | --- | --- |
| Fatura | `cte`, `valor` e `pedido` ou `nf` | `tipo` (entrega ou reentrega), `peso` em kg |
| Pedidos | `pedido`, `nf`, `data`, `cep`, `transportadora`, `valor`, `peso`, `medidas` | `cotado` |

Medidas em centímetros: `40x30x20` ou `2*40x30x20 + 60x10x10`.

## Decisões técnicas

**A causa é achada refazendo a conta.** Para saber se o erro é de peso ou de preço, `src/core/conciliacao.ts` recalcula o frete pelo contrato usando o peso que a transportadora cobrou. A distância entre esse valor e o devido é a parte do peso; o que sobra é a parte do preço. As duas somam sempre a diferença, e a maior dá nome à divergência. Uma cobrança com os dois erros mostra os dois.

**A tabela que vale é a do dia do despacho.** Reajuste é uma vigência nova, nunca uma edição da anterior. A memória do cálculo fica gravada na linha da fatura, então a prova de uma contestação antiga não muda quando a tabela muda. “Reconferir” refaz a conta só do que ainda não foi decidido.

**Duplicidade depende da ordem.** A primeira cobrança importada vale e as seguintes, na mesma fatura ou em outra, são duplicadas. Por isso a fatura é conferida inteira de uma vez, e excluir uma fatura reconfere as que vieram depois dela.

**Número ambíguo não é adivinhado.** “12.500” pode ser doze e meio ou doze mil e quinhentos. O leitor decide pelo arquivo: uma vírgula decimal em qualquer linha define o padrão de todas. Se nada no arquivo resolve, a linha é recusada, com o número dela na mensagem.

**A situação da contestação é calculada.** Aguardando, atrasada, a creditar e encerrada saem dos valores respondidos, dos créditos e da data. Não há um campo de status para ficar em desacordo com eles.

O que ele não resolve:

- ICMS calculado por dentro, taxas de difícil acesso ou agendamento e devolução; os preços da tabela são finais.
- Um pedido dividido em dois CT-es de entrega: o segundo aparece como duplicado.
- Contestar de novo um item negado.
- XML de CT-e e arquivos EDI. O leitor de CSV só foi testado com arquivos sintéticos.
- Login e permissões.

As faixas de CEP por estado são aproximadas aos cinco primeiros dígitos e servem só para agrupar a análise.

## Estrutura

```
src/core/     regras puras: frete, conciliação, contestação, análise e CSV
src/server/   esquema, dados de exemplo, serviços e rotas (Hono + SQLite)
src/web/      telas em React
src/demo/     adaptador de banco para o navegador
tests/        regras e API
```

## Testes

`pnpm check` roda tipos, testes e build. `CHROMIUM=/caminho/do/chromium pnpm captura` refaz as imagens de `docs/` e falha se houver erro no console ou rolagem lateral.

## Licença

MIT
