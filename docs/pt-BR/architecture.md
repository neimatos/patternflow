# Arquitetura

[English](../architecture.md) | **Português (Brasil)**

## Dois lugares

| Lugar | Contém |
|---|---|
| **O kit** (este pacote, ou `.patternflow-ai-factory/kit/` quando vendorizado) | Só código: `engine/` (driver, hooks, bibliotecas, prompts, módulos de decisão), `bin/` (CLI), `server/` (dashboard), `skills/` (skills do plugin), `cloud-skills/` (skills para a session na nuvem de um provider), `template/` (o que o `init` copia), `packs/` (catálogos de blocks). |
| **O projeto** (`<primary repo>/.patternflow-ai-factory/`) | Tudo o que pertence ao projeto: configuração, pattern registry, docs, agentes, design tokens, os seus próprios packs e, em `loop/`, os dados dos runs (journals, estatísticas de lane, gates, state). |

"O kit é somente leitura", nos guards e nos outros documentos, quer dizer os
arquivos do kit dentro do projeto: configuração, agentes, regras e
protocolos, não os registros das tasks.

O kit nunca guarda estado em si mesmo, então uma instalação atende vários
projetos e uma atualização do plugin não altera dados de nenhum projeto.

## Repositórios

Um projeto tem um **repositório primário**, que contém `.patternflow-ai-factory/`, e
opcionalmente um **repositório secundário**. Cada um tem um id definido em
`loop.config.json` (`repos.primary.name`, `repos.secondary.name`). Os ids são o
que o pattern registry e os planos usam no campo `repo`. Quando uma task afeta os
dois, o repositório secundário é construído e recebe o commit primeiro.

## O loop, passo a passo

1. **Início.** O driver obtém um lock de run, faz fast-forward da branch
   base quando ela está atrás do remoto e abre o journal e o ledger de eventos.
2. **Plan.** Uma session de planejamento persistente (o Sr. PE) lê o backlog e
   retorna uma caixa de resposta `LOOP-PLAN`: a task, suas partes e unidades, e a lane.
3. **Roteamento.** O driver valida a lane contra o pattern registry. Um plano sem lane
   válida vai para um pequeno roteador de fallback. Um módulo de decisão
   opcional pode reler as evidências, e uma proposta `novel` pode ficar retida
   em um lane gate para o owner.
4. **Branch.** O driver faz checkout de uma branch de task por repositório que
   a task afeta.
5. **Run.** Uma session nova da CLI de código executa a task (o Claude Code por
   default; qualquer CLI definida como [provider](providers.md)):
   - `mechanical`: uma única session com um comando de verificação;
   - `pattern`: uma única session que recebe o exemplar, o delta e uma allow-list;
   - `novel`: a skill de pipeline da task, um agente por fase.
6. **Proteção.** Hooks injetados em cada session restringem leituras à
   allow-list, negam escritas no kit, negam `git push` e commits em branches
   protegidas, e emitem um evento por tool call. Com uma CLI sem hooks, o driver
   confere o kit depois da session: arquivos alterados são restaurados, e cada
   alteração é um evento `violation`.
7. **Close.** A session termina com uma caixa de resposta `LOOP-RESULT`. O driver confere se
   o `DONE.md` na branch base contém a task, registra custo e tempo da lane
   e, opcionalmente, chama um script publicador. Antes do próximo plano,
   quando o `DONE.md` passa de `done.maxLines` ou um milestone acabou de ser
   aprovado, o driver move as entradas mais antigas para
   `docs/20-tasks/archive/DONE-<rótulo>.md` em um commit próprio, para que
   nenhum agente tenha um `DONE.md` grande para ler; o
   `patternflow history <T-ID>` encontra uma entrada em qualquer um deles.
8. **Recuperação.** Um limite de uso pausa e retoma a mesma session. Uma lane
   que falha cai para `novel`. Uma decisão que ninguém previu é escalada para a
   session de planejamento, ou fica estacionada para o owner.

## Glossário

| Termo | Significado |
|---|---|
| Sr. PE | Senior Principal Engineer: a session de planejamento do loop. Ele planeja cada task, propõe a lane dela e decide o que ninguém previu, pelo `PRODUCT-VISION` e pelo `DECISION-POLICY`; nunca escreve código nem executa nada. Começou como uma persona de agente e passou a fazer parte do loop. Um projeto pode dar um nome a ele (`srpe.name`, `patternflow srpe name <name>`). Veja o README, "O Sr. PE" |
| Lane | Quanta liberdade uma task recebe: `mechanical`, `pattern` ou `novel` |
| Gate | Um ponto em que o loop espera o owner: o lane gate, os milestones |
| Block | Uma peça com que um projeto começa, em um pack: UI, layout, estilo ou backend |

## Onde as coisas são gravadas

| Arquivo | Gravado por | Versionado no git |
|---|---|---|
| `.patternflow-ai-factory/loop/journal/<run>.md` | driver | sim |
| `.patternflow-ai-factory/loop/journal/<run>.ndjson` (ledger de eventos) | driver, hook de eventos | sim |
| `.patternflow-ai-factory/state/events/current.ndjson` (stream ao vivo) | driver, hook de eventos | não |
| `.patternflow-ai-factory/loop/state/state.json` | driver | não |
| `.patternflow-ai-factory/loop/gates/<task>.lane.md` e `.answer.json` | driver, owner | não |
| `.patternflow-ai-factory/loop/lane-stats.json` | driver | sim |
| `.patternflow-ai-factory/state/control/*.json` | CLI, dashboard | não |
| `docs/20-tasks/TODO.md`, `DONE.md`, `plans/`, `active/` | sessions | sim |
| `docs/20-tasks/archive/DONE-<rótulo>.md`, `archive/plans/` | driver (rotação do DONE), `docs-scribe` (planos no fechamento) | sim |
| `.patternflow-ai-factory/design/tokens.json` | owner (somente leitura em um run) | sim |

## Pontos de extensão

- **Agentes:** `patternflow new-agent <name>` cria um a partir do template em
  `.patternflow-ai-factory/agents/`; o `patternflow sync-agents`, e o driver no início de
  todo run, o escrevem em `.claude/agents/` com todo caminho do kit absoluto para aquela
  máquina. Essa cópia não é versionada pelo git. Planos, specs e briefs também usam
  caminhos absolutos; o driver reporta os relativos em um plano.
- **Prompts:** um arquivo em `.patternflow-ai-factory/loop/prompts/<name>.md` substitui o
  prompt do engine de mesmo nome para aquele projeto. Para que serve cada
  prompt e as regras que seguem: [prompts.md](prompts.md).
- **Publicador:** defina `FACTORY_PUBLISH_TASK` com um script; o driver o chama
  depois que uma task fecha (`<script> <task-id>`, depois `<script> --bookkeeping`)
  e registra a saída no journal. Sem ele, nada é enviado com push.
- **Provider de decisão:** `engine/decisions/client.mjs` é o único arquivo que
  conversa com um provider. `ask({ state, questions })` retorna respostas tipadas.
