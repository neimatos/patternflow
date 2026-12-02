# Providers de modelo

[English](../providers.md) | **Português (Brasil)**

O PatternFlow não chama nenhuma API de modelo por conta própria. Cada session é
um run de uma CLI de código: o driver entrega a ela um prompt pelo stdin, espera
e lê o resultado. Qual CLI roda as sessions é uma configuração, `provider` em
`.patternflow-ai-factory/loop/loop.config.json`.

| `provider.id` | O que roda as sessions |
|---|---|
| `claude` (default) | Claude Code (`claude -p`) |
| `command` | Qualquer CLI que leia o prompt pelo stdin e trabalhe sem fazer perguntas |

## Modelos são tiers

Todo nome de modelo na config (`models.srpe`, `models.task`, o `model` de cada
lane, `router.model`) é um tier ou o id exato de um modelo:

| Tier | Usado para | Default no Claude Code |
|---|---|---|
| `strong` | Planejamento (Sr. PE) | `opus` |
| `balanced` | Sessions de task: lanes novel e pattern | `sonnet` |
| `fast` | Roteador, lane mechanical, smoke test | `haiku` |

`provider.models` associa cada tier ao id de modelo do provider. Os nomes do
Claude `opus`, `sonnet` e `haiku` são aceitos como aliases dos três tiers, então
configs escritas antes dos tiers continuam funcionando. Qualquer outro nome é
passado à CLI como está.

## Claude Code

```json
"provider": {
  "id": "claude",
  "bin": "claude",
  "models": { "strong": "opus", "balanced": "sonnet", "fast": "haiku" }
}
```

A chave legada `claudeBin` ainda é lida quando `provider.bin` não existe.

## Qualquer outra CLI

```json
"provider": {
  "id": "command",
  "name": "My CLI",
  "command": ["my-cli", "run", "--model", "{model}", "-"],
  "resume": ["my-cli", "resume", "{session}", "-"],
  "output": "text",
  "models": { "strong": "big-model", "balanced": "mid-model", "fast": "small-model" },
  "usageLimit": "rate limit|quota exceeded",
  "subagents": false
}
```

| Chave | Significado | Default |
|---|---|---|
| `command` | O comando e seus argumentos, como lista. O prompt é escrito no seu stdin | obrigatório |
| `resume` | O comando que continua uma session, usado depois de um limite de uso | nenhum: a session começa de novo com o prompt original |
| `output` | `text`: o stdout é o resultado. `json`: o stdout é um objeto JSON, ou JSON lines (o último objeto é lido) | `text` |
| `fields` | Com `json`: onde estão `result`, `sessionId`, `cost`, `tokensIn`, `tokensOut` e `error`, como caminhos com pontos | os nomes de campo do Claude Code |
| `models` | Tier para id de modelo | os nomes passam como estão |
| `usageLimit` | Expressão regular que distingue um limite de uso de uma falha, no stderr e no stdout | o default compartilhado |
| `subagents` | `true` quando a CLI consegue passar trabalho para subagentes pelo nome | `false` |

Placeholders em `command` e `resume`: `{model}`, `{effort}`, `{session}`,
`{budget}`. Um argumento que é só um placeholder sem valor é removido, junto
com a flag logo antes dele.

Exemplos, para adaptar: confira as flags da versão que você tem instalada.

```json
"command": ["codex", "exec", "--model", "{model}", "-"]
```

```json
"command": ["gemini", "--model", "{model}", "--yolo"]
```

## O que muda sem o Claude Code

O Claude Code dá ao driver hooks que rodam antes de cada tool call. Outra CLI
não tem nenhum, então algumas regras mudam:

| Regra | Claude Code | Outra CLI |
|---|---|---|
| O kit é somente leitura | Negado antes da escrita (kit-guard, bash-guard) | Verificado depois da session: um arquivo do kit alterado é restaurado, um novo é removido, um commit no kit é reportado. Cada um é um evento `violation` |
| Sem `git push` | Negado antes de rodar (bash-guard) | Reportado depois da session (refs remotas comparadas) |
| Escopo de leitura de uma task | Imposto (pack-guard) | Só uma regra no prompt |
| Métricas de tool calls e a view Tool calls | Registradas pelo hook de eventos | Não disponível |
| Custo por session | Lido do JSON da CLI | Só com `output: json` e um campo de custo |
| Limite de budget por session | `--max-budget-usd` | Só se a CLI tiver uma flag para isso (`{budget}`) |
| Transcrições das sessions nos registros dos runs | Exportadas | Não disponível |
| Agentes | Subagentes do Claude Code (`.claude/agents`) | A session é instruída a ler `.patternflow-ai-factory/agents/<name>.md` e fazer ela mesma o trabalho de cada agente |

Rode uma CLI sem hooks só em um ambiente descartável (veja
[security.md](security.md)). O `patternflow doctor` informa o provider, verifica
seu binário e avisa quando os hooks não estão disponíveis.

O lane router do módulo de decisão é um serviço separado e opcional
(`decisions.laneRouter`) e não depende do provider.
