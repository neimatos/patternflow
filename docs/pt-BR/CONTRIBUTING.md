# Como contribuir com o PatternFlow

[English](../../CONTRIBUTING.md) | **Português (Brasil)**
> Esta é uma tradução. Em caso de divergência, vale a versão em inglês.

Obrigado por considerar uma contribuição. Esta página é tudo o que você precisa
para ter uma mudança aceita.

## Formas de ajudar

- **Reporte um bug** ou um comportamento confuso, com o comando que você rodou
  e o que você esperava.
- **Melhore o texto que os agentes leem**: prompts, definições de agentes,
  pipelines e documentos de protocolo. Uma regra mais curta e mais clara é uma
  melhoria real. Como eles se encaixam: [prompts.md](prompts.md).
- **Adicione um starter pack**: um pattern registry seed e standards para uma
  stack, ou blocks para o pack core ([packs/README.md](../../packs/README.md)).
- **Experimente outra CLI de código** com o provider `command` e compartilhe uma
  configuração de `provider` que funcione ([providers.md](providers.md)).
- **Escolha um item do roadmap** no [README](../../README.pt-BR.md#roadmap).
  Abra uma issue antes, para que a abordagem seja combinada antes de você
  escrever código.

### Boas primeiras contribuições

| Área | Exemplo | Onde |
|---|---|---|
| Docs | Um passo mais claro, um exemplo que falta, uma tradução para português que está pendente | `docs/`, `docs/pt-BR/` |
| Testes | Um caso que o driver trata mas que nenhum teste mostra | `test/`, `engine/lib/test/` |
| Módulos do driver | Um teste unitário para um módulo de `engine/run/` (o `ctx` dele é um objeto simples no teste) | `engine/run/` |
| Dashboard | Uma view ou um gráfico que lê dados que a API já retorna | `server/public/index.html` |
| Packs | Um preview de block, uma opção, uma layer | `packs/core/pack.json` |
| Providers | Um exemplo de `provider` testado para uma CLI de código | `docs/providers.md` |

Issues com o label `good first issue` estão prontas para serem escolhidas.

## Configuração

```bash
git clone https://github.com/neimatos/patternflow
```

```bash
cd patternflow && npm install
```

```bash
npm test
```

Requisitos: Node.js 20.12 ou posterior e git. O CI roda os testes no Node 20,
22 e 24 (Linux) e no Node 22 (macOS). Os testes rodam o driver real contra
repositórios git temporários e uma CLI substituta; eles não precisam de rede nem
de conta de modelo.

| Comando | O que faz |
|---|---|
| `npm test` | Todos os testes (`npm test -- providers` roda os arquivos cujo nome corresponde) |
| `npm run lint` | Formatação (LF, newline final, sem espaços no fim da linha), JSON e sintaxe, depois ESLint |
| `npm run test:coverage` | Testes com um relatório de coverage (Node 22 ou posterior) |
| `npm run check` | Os textos de ajuda da CLI e o pack core |
| `npm run smoke:plugin` | Instala este checkout como plugin do Claude Code com o `claude` real, numa pasta home descartável, e confere a cópia instalada; não faz parte do `npm test` |
| `npm run smoke:live` | Uma chamada real ao serviço de decisão (precisa de `TYPESAFE_API_KEY`); não faz parte do `npm test`. No CI: Actions, **Live smoke test**, executado à mão |
| `npm run demo` | Um projeto descartável com um run, no dashboard em `http://127.0.0.1:4390/?t=demo` |

O `npm install` traz o ESLint só para desenvolvimento; o próprio kit não precisa
de nenhum pacote para rodar.

Para testar sua mudança em um projeto, rode a CLI a partir do seu clone:

```bash
node /path/to/patternflow/bin/patternflow.mjs doctor
```

## Onde ficam as coisas

Cada pasta tem um guia curto: [engine](../../engine/README.md),
[bin](../../bin/README.md), [server](../../server/README.md), [skills](../../skills/README.md),
[cloud-skills](../../cloud-skills/README.md),
[template](../../template/README.md), [docs](README.md).

## Regras

- **Testes e lint.** Rode `npm test` e `npm run lint` antes de enviar uma
  mudança. Adicione um teste quando alterar o driver, um hook, uma biblioteca
  em `engine/lib`, as operações da CLI ou as fontes de dados do servidor.
- **Nenhuma dependência obrigatória.** O engine, a CLI e o servidor rodam só
  com Node. Uma dependência opcional precisa de um motivo claro.
- **Contratos.** Nunca renomeie um tipo de evento, um comando de controle, um
  campo do registry, uma chave de config ou um campo das caixas de resposta `LOOP-PLAN` e
  `LOOP-RESULT` sem atualizar os documentos de protocolo em
  `template/docs/50-standards/` e os schemas em `schemas/` na mesma mudança. O
  que é estável e como pode mudar: [stability.md](stability.md).
- **Neutro quanto ao provider.** O driver fala com a CLI de código só por meio
  de `engine/providers/`. O código fora dali não pressupõe o Claude Code.
- **Texto para agentes é produto.** Mantenha-o curto, declare cada regra uma
  única vez e não adicione uma regra que o kit não consiga verificar ou que um
  agente não consiga seguir.
- **Comentários.** Em inglês. Os arquivos do driver (`engine/run.mjs`,
  `engine/run/`) também trazem uma versão em pt-BR do comentário de abertura
  e dos cabeçalhos de seção, marcada com `pt-BR:`; altere os dois juntos.
- **Nenhum dado de projeto.** Nada de um projeto privado entra no kit: nomes,
  caminhos, ids de task, credenciais. Os exemplos usam nomes neutros.
- **Inglês para o código e para o texto que os agentes leem. Sem emojis.** A
  documentação para usuários é escrita primeiro em inglês e traduzida para
  português (Brasil) em `docs/pt-BR/` e `README.pt-BR.md`; uma mudança em uma
  deve atualizar a outra, ou dizer no pull request que a tradução está
  pendente.

## Pull requests

1. Crie a branch a partir de `main` e abra o pull request para `main`.
   Cada release é um commit com tag nela.
2. Mantenha um assunto por pull request; um pequeno é revisado mais rápido.
3. Descreva o que mudou, por quê e como você verificou.
4. Mensagens de commit: `type: message` (`feat`, `fix`, `docs`, `chore`,
   `refactor`, `test`).
5. Adicione uma linha ao `CHANGELOG.md` em **Unreleased**.
6. O CI precisa passar. Um mantenedor revisa; espere uma primeira resposta em
   até uma semana.

Releases: [releasing.md](releasing.md).

Ao contribuir, você concorda que sua contribuição é licenciada sob a
[Apache License 2.0](../../LICENSE) e em seguir o
[Código de Conduta](CODE_OF_CONDUCT.md).

## Segurança

Não abra uma issue pública para uma vulnerabilidade. Veja o
[SECURITY.md](../../SECURITY.md) (em inglês).
