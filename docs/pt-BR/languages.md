# Idiomas

[English](../languages.md) | **Português (Brasil)**

O PatternFlow escreve em inglês tudo o que um agente lê: prompts, definições de
agentes, documentos de protocolo, o registry, planos, mensagens de commit. Você
pode escrever e ler no seu idioma; esta página diz quanto isso custa, por que o
kit padroniza no inglês, e como o módulo de tradução deixa você trabalhar no
seu idioma sem pagar esse custo em cada session.

## Por que inglês

| Motivo | O que acontece com outro idioma |
|---|---|
| **Tokens** | O mesmo conteúdo ocupa mais tokens. Cada session que lê uma entrada do TODO, um plano ou um standard paga a diferença de novo, e uma task é lida por várias sessions e agentes |
| **Tempo** | O output é gerado token a token: mais tokens para a mesma resposta é uma session mais longa |
| **Um só vocabulário** | Lanes, gates, chaves do registry, tipos de evento e contratos de agentes são comparados pelo nome. Idiomas misturados dividem um conceito em várias palavras |
| **Qualidade** | Os modelos são mais fortes em inglês. A Anthropic informa os resultados do Claude em outros idiomas como percentual dos resultados em inglês: próximos para idiomas muito usados, menores para outros ([multilingual support](https://platform.claude.com/docs/en/build-with-claude/multilingual-support)) |

Um modelo lê o seu texto como ele é: ele **não** o traduz para o inglês por
conta própria antes. Então, quando você escreve em outro idioma, cada session
que lê o seu texto paga por isso: mais tokens para o mesmo significado, e um
modelo que conhece esse idioma menos do que o inglês.

O [módulo de tradução](#módulo-de-tradução) leva esse custo para um único
passo fora das sessions: o PatternFlow traduz o seu texto uma vez, antes de
qualquer session lê-lo, e dali em diante todas as sessions leem inglês.

## Verificação: quantos tokens a mais

Os tokenizers são construídos principalmente a partir de texto em inglês, então
outros idiomas se dividem em mais pedaços, e mais curtos.

- Pesquisa: o mesmo texto traduzido para idiomas diferentes pode ocupar até
  15 vezes mais tokens, em 17 tokenizers, inclusive os feitos para muitos
  idiomas; a diferença é maior para idiomas distantes do inglês e para
  escritas não latinas (Petrov et al., *Language Model Tokenizers Introduce
  Unfairness Between Languages*, NeurIPS 2023,
  [arXiv 2305.15425](https://arxiv.org/abs/2305.15425)).
- Este repositório: os docs em inglês e as traduções em português (Brasil)
  têm o mesmo conteúdo. Só o texto corrido (sem código, tabelas ou links),
  medido em onze dos pares de documentos:

  | Medida | Inglês | Português | Português / inglês |
  |---|---:|---:|---:|
  | Palavras | 4.292 | 4.766 | 1,11 |
  | Caracteres | 25.337 | 27.717 | 1,09 |
  | Tokens, `cl100k_base` | 5.982 | 7.809 | 1,31 |
  | Tokens, `o200k_base` | 5.965 | 7.035 | 1,18 |

  Os docs em português mantêm os termos técnicos em inglês, então um texto
  todo em português difere mais. Os dois tokenizers são públicos
  (`js-tiktoken`); o tokenizer do Claude não é público. Para medir o seu
  próprio texto no Claude, use o endpoint de token counting da API do Claude
  ([token counting](https://platform.claude.com/docs/en/build-with-claude/token-counting)).

Regra prática: para idiomas próximos do inglês (português, espanhol, francês,
italiano, alemão), conte com algo entre um quinto e um terço de tokens a mais;
para idiomas com outras escritas (árabe, hindi, chinês, japonês, coreano,
russo), muitas vezes de duas a várias vezes mais. Meça antes de decidir.

## O que fica no seu idioma

- O que você lê: respostas no chat e os outputs que você escolher no módulo
  de tradução (abaixo).
- Comentários no código: seguem a convenção do seu projeto.
- Nomes: produto, pessoas, lugares, moedas, termos legais.

## Módulo de tradução

Escreva no seu idioma; os agentes recebem inglês. Ative em
`.patternflow-ai-factory/factory.config.json`:

```json
"i18n": {
  "language": "pt-BR",
  "condense": true,
  "files": [".patternflow-ai-factory/docs/00-product"],
  "outputs": ["gate", "journal"],
  "glossary": ".patternflow-ai-factory/i18n/glossary.md",
  "onUntranslated": "stop"
}
```

| Chave | Significado | Default |
|---|---|---|
| `language` | O seu idioma, como tag (`pt-BR`, `es`, `fr`, `ja`...). `null` ou inglês desliga o módulo | desligado |
| `condense` | Ao traduzir, também corta enchimento, repetição e cortesia. Fatos nunca são removidos (veja abaixo) | `true` |
| `files` | Documentos que você escreve inteiros, traduzidos arquivo por arquivo | os docs do produto |
| `outputs` | O que volta no seu idioma: `gate` (o relatório do lane gate) e `journal` (o journal do run) | nenhum |
| `glossary` | Termos que nunca são traduzidos, um por linha: nomes, termos do domínio, moedas | `.patternflow-ai-factory/i18n/glossary.md` |
| `onUntranslated` | `stop`: o driver não começa enquanto houver texto seu fora do inglês. `warn`: começa e avisa | `stop` |

### Como funciona

1. **Você escreve no seu idioma**: entradas do TODO (uma seção por task) e os
   documentos em `files`.
2. **Você traduz**: `patternflow translate` traduz (e condensa) cada entrada e
   documento que não está em inglês, no próprio arquivo, pelo tier `fast` do
   seu [provider](providers.md). O seu original fica em
   `.patternflow-ai-factory/i18n/originals/`. Revise com `git diff` e faça o commit.
   `patternflow translate --check` lista o que falta.
3. **O run usa só inglês.** O driver não começa enquanto houver texto seu fora
   do inglês (`onUntranslated: "stop"`). Um pedido de direct change
   (`--direct-change-adhoc`) no seu idioma é traduzido pelo driver antes de a
   session recebê-lo.
4. **Você confere o sentido no gate.** O relatório do lane gate mostra o seu
   original abaixo da entrada em inglês. Com `outputs: ["gate"]`, uma cópia do
   relatório no seu idioma é gravada ao lado (`<task>.lane.<idioma>.md`).
5. **Você lê o run no seu idioma.** Com `outputs: ["journal"]`, o journal de
   um run terminado é copiado para
   `.patternflow-ai-factory/i18n/<idioma>/journal/<run>.md`; `patternflow translate
   --journal <run>` faz isso para qualquer run. Os agentes nunca leem essas
   cópias.

Ao ativá-lo, você concorda que os seus inputs sejam traduzidos antes de chegar
ao modelo: uma tradução barata a cada mudança, em vez dos tokens a mais do seu
idioma em cada session que os lê.

### O que protege o seu sentido

- **Código nunca vai para o modelo.** Blocos de código, código inline, links e
  ids de task são trocados por placeholders antes da chamada e devolvidos
  depois.
- **Os fatos são conferidos.** O resultado precisa manter cada placeholder uma
  vez, cada número (`1,5` e `1.5` contam como o mesmo) e cada termo do
  glossário. Um resultado condensado que perdeu algum é refeito sem condensar;
  se esse também perder, o seu texto fica como foi escrito e isso é informado.
- **O seu original é guardado**, mostrado no gate, e é ele que você edita:
  mude-o, coloque-o de volta no TODO.md ou no documento, e traduza de novo.

### Limites

- **Experimental.** O módulo é testado com um modelo substituto; o prompt e
  as conferências dele ainda não foram medidos em projetos reais. Revise cada
  tradução antes do commit e informe o que der errado.
- A condensação vale só para o texto que está sendo traduzido. Texto que você
  escreve em inglês fica como está.
- Só o TODO, os documentos em `files` e os pedidos de direct change são
  traduzidos. Standards e outros docs que você escreve no seu idioma:
  acrescente a pasta deles em `files`.
- As respostas de gate são lidas como você as escreve; escreva o raciocínio em
  inglês quando puder.
- A conferência pega números, código e termos perdidos, não uma mudança de
  sentido: para isso existe a view lado a lado no gate.
