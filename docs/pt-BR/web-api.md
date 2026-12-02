# API HTTP

[English](../web-api.md) | **Português (Brasil)**

`patternflow serve` expõe a API e o dashboard em uma única porta. Toda
requisição a `/api` precisa do token impresso na inicialização
(`--token <t>` ou `FACTORY_TOKEN` o define; a porta default é a 4321, `--port`):
envie-o no header `x-factory-token` (um parâmetro de query `t` é aceito apenas para `GET`).

## Projetos

O servidor atende todos os projetos de `~/.patternflow/projects.json`. O
projeto da pasta onde o `serve` é iniciado é adicionado automaticamente.

| Requisição | Corpo | Efeito |
|---|---|---|
| `GET /api/projects` | | Projetos registrados com estado do driver, gates pendentes, sessions ativas e último run |
| `POST /api/projects` | `{ root }` | Registra um repositório que tenha `.patternflow-ai-factory` |
| `DELETE /api/projects/<id>` | | Remove-o do registry; o repositório não é alterado |

Todas as outras rotas têm escopo de um projeto: `/api/p/<id>/...`, exceto
os documentos do kit:

| Requisição | Efeito |
|---|---|
| `GET /api/docs` | Os documentos por tema, e os que o `?` de cada página do dashboard abre |
| `GET /api/docs/<id>?lang=en\|pt-BR` | O Markdown de um documento, do pacote instalado, em português quando existe; com o caminho e o link no GitHub |
| `GET /docs-img/<nome>` | Uma imagem de `docs/images/` que os documentos mostram (sem token: são públicas) |

## Leitura

| Requisição | Retorna |
|---|---|
| `GET /api/p/<id>/project` | Nome, repositórios, branch base, milestones, pid do driver, modelos, lanes, estatísticas de lane |
| `GET /api/p/<id>/runs` | Runs, dos mais recentes para os mais antigos, cada um com seu `source`: `working tree` ou a ref do git que a contém |
| `GET /api/p/<id>/runs/<runId>` | Resumo de um run |
| `GET /api/p/<id>/runs/<runId>/events?after=<n>` | Eventos do run |
| `GET /api/p/<id>/runs/<runId>/metrics` | Tool calls por session, por agente e por ferramenta, com falhas e negações |
| `GET /api/p/<id>/runs/<runId>/gantt` | O run dividido em segmentos de fase por task, com horários de início e fim |
| `GET /api/p/<id>/timing?tasks=<n>` | As últimas `n` tasks concluídas (15 por default, no máximo 60) com minutos por fase, total e tempo de espera |
| `GET /api/p/<id>/runs/<runId>/journal` | O journal do run (Markdown) |
| `GET /api/p/<id>/events/current?after=<n>` | Eventos do stream ao vivo |
| `GET /api/p/<id>/events/stream` | Server-sent events: uma mensagem por evento novo; um evento `reset` quando um novo run começa |
| `GET /api/p/<id>/sessions` | Sessions do Claude Code do projeto nesta máquina |
| `GET /api/p/<id>/sessions/<sessionId>` | Uma session como árvore de seus subagentes e das chamadas deles |
| `GET /api/p/<id>/tasks` | Entradas do backlog em `TODO.md` com o estado de execução |
| `GET /api/p/<id>/gates` | Lane gates pendentes com o relatório |
| `GET /api/p/<id>/registry` | Entradas do pattern registry |
| `GET /api/p/<id>/box` | Os blocks dos packs com a situação de cada um no projeto, os design tokens, o conjunto de ícones e a stack com a sua sugestão |

Os eventos seguem `.patternflow-ai-factory/docs/50-standards/EVENT-SCHEMA.md`.

## Ação

| Requisição | Corpo | Efeito |
|---|---|---|
| `POST /api/p/<id>/run` | `{ once?, task?, lane?, laneGate?, targetBase?, approve? }` | Inicia o driver em segundo plano, como processo independente. `409` quando já há um rodando |
| `POST /api/p/<id>/control` | `{ cmd, task?, milestone? }` | Grava um comando de controle (`pause`, `resume`, `kill`, `skip`, `retry`, `approve`, `start_task`) |
| `POST /api/p/<id>/gates/<task>/answer` | `{ confirmed: true }` ou `{ lane, reasoning }` | Responde a um lane gate |
| `POST /api/p/<id>/fetch` | | Roda `git fetch --all --prune` para que runs enviados com push de outro lugar fiquem visíveis |

A API aceita apenas esses comandos e campos, cada um validado; qualquer outra
coisa é recusada ou descartada. Ela nunca recebe um comando livre, e `set_cap`
não é aceito aqui (é um arquivo de controle que o owner escreve).

## Fases

A medição de tempo usa seis fases fixas: Plan, Spec, Build, Verify, Review e
Close. Sessions de planejamento e de roteamento são Plan. Dentro de uma session
de task, a fase de um agente vai do seu lançamento até o próximo lançamento
naquela session, porque os agentes costumam ser lançados em segundo plano e o
fim da chamada não informa quando o agente terminou. Agentes lançados com
menos de dez segundos de diferença compartilham uma fase, nomeada pelo
primeiro. O trabalho da própria session, e qualquer agente que um projeto
defina além dos principais, é Build.

O total de uma task é a soma de suas fases. O gráfico Timing desenha uma
coluna por task, empilhada por fase, de modo que a altura da coluna é esse
total.

## De onde vêm os dados

| View | Origem |
|---|---|
| Runs, tool calls | Os ledgers dos runs (`.patternflow-ai-factory/loop/journal/<run>.ndjson`), que são arquivos versionados: lidos da working tree e de todas as branches locais e de rastreamento remoto |
| Live | O arquivo do stream ao vivo do checkout |
| Sessions | Transcrições do Claude Code em `~/.claude/projects/`, uma pasta por raiz de repositório; cada subagente tem sua própria transcrição, então as chamadas são atribuídas com exatidão |

As views de session podem conter saída de comandos. Formatos comuns de
credenciais são mascarados antes de qualquer envio, e `serve --no-output` deixa
a saída de comandos de fora.

Uma session na nuvem não alcança um dashboard na sua máquina. Os runs dela
chegam até ele pelo git: o driver publica os registros dos runs na branch
`patternflow-records`, e o dashboard os lê depois de um fetch. Com
`records.transcripts` ativado, as árvores de session desses runs chegam do
mesmo jeito e aparecem em Sessions com a branch como origem. Sessions que não
fazem parte de um run do loop ficam na máquina que as executou.

## Snapshot

```bash
patternflow serve --snapshot <arquivo> [--runs <n>] [--sessions <n>] [--no-output]
```

Escreve o dashboard do projeto atual como uma página única e autossuficiente
e não inicia servidor: é a página que o `serve` envia, com as respostas de
todas as rotas de leitura acima embutidas. Serve para onde nenhum navegador
alcança o servidor, a session na nuvem de um provider, que publica o arquivo
do seu jeito (no Claude Code, a skill `patternflow-dashboard` o publica como
um Artifact privado; veja [running.md](running.md)).

- Todas as páginas e documentos estão lá, com o resumo, as fases e as
  métricas de tool calls de cada run. Os eventos e o journal dos 10 runs mais
  novos e as árvores das 20 sessions mais novas vão completos (`--runs`,
  `--sessions`); a página fica abaixo de 12 MB, deixando os mais antigos de
  fora primeiro.
- Ela só mostra: não há por trás nenhuma rota que mude algo, então os botões
  que rodam, pausam, respondem a um gate ou fazem fetch ficam desligados ou
  avisam isso.
- Ela não faz nenhuma requisição de rede e não precisa de token. Quem tem o
  arquivo tem o conteúdo: vale o mesmo mascaramento das views de session, e
  `--no-output` deixa a saída de comandos de fora.

## Atribuição de tool calls

Nos ledgers dos runs, cada evento `session.tool` traz o id da session. Chamadas feitas dentro de um subagente
também trazem `agentType` e `agentId` quando o Claude Code os fornece. Quando
não fornece, as métricas atribuem a chamada ao agente lançado mais recentemente
naquela session.
