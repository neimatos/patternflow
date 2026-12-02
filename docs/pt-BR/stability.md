# Estabilidade e versionamento

[English](../stability.md) | **Português (Brasil)**

O PatternFlow está em `0.x`: experimental. Esta página diz sobre o que você pode
construir, o que pode mudar e como as mudanças chegam a um projeto.

## O que é estável, o que é experimental

| Superfície | Situação | Mudanças |
|---|---|---|
| Comandos da CLI e suas flags (`patternflow --help`, `patternflow run --help`) | Estável | Removidos ou renomeados só em uma versão minor, com o nome antigo mantido como alias por pelo menos uma versão minor |
| Arquivos de config: `loop.config.json`, `factory.config.json` | Estável, versionado por `schemaVersion` | Chaves novas a qualquer momento; uma chave renomeada ou removida incrementa `schemaVersion` e ganha uma nota de migração |
| Entrada do pattern registry (`templates/features.json`) | Estável | A mesma regra dos arquivos de config |
| Eventos (envelope, tipos listados em `EVENT-SCHEMA.md`) | Envelope estável; os payloads podem ganhar campos | Um tipo nunca é renomeado; um tipo removido é anunciado uma versão minor antes |
| Comandos de controle (`CONTROL-PROTOCOL.md`) | Estável | O mesmo que os eventos |
| Caixas de resposta `LOOP-PLAN`, `LOOP-RESULT`, `LOOP-DECISION` | Estável | Alteradas junto com os prompts e os documentos de protocolo |
| API HTTP do dashboard (`docs/web-api.md`) | Experimental | Pode mudar em qualquer versão minor; registrado no changelog |
| Block packs e design tokens | Experimental | O pack core pode mudar blocks e opções em qualquer versão minor |
| Configuração do provider (`provider`) | Experimental | Chaves e providers novos podem ser adicionados |
| Módulo de tradução (`i18n`, `patternflow translate`) | Experimental | Chaves, prompt e conferências podem mudar em qualquer versão minor |
| Módulos em `engine/` importados diretamente | Interno | Nenhuma promessa: use a CLI, os arquivos e a API HTTP |

Os JSON Schemas em [`schemas/`](../../schemas) são a forma legível por máquina
dos formatos estáveis: `loop.config`, `factory.config`, `event`,
`control-command`, `registry-entry`. O `patternflow doctor` valida os dois
arquivos de config contra eles; o `patternflow validate-registry` verifica as
regras mais profundas do registry.

## Versões

Versionamento semântico, com a regra do `0.x`: enquanto a versão major for 0,
uma versão minor (`0.2.0`) pode quebrar uma superfície estável, e diz isso no
changelog em **Breaking**; um patch (`0.2.1`) nunca quebra. A partir de `1.0.0`,
só uma versão major quebra uma superfície estável.

## Descontinuação

Uma superfície estável nunca é removida sem aviso:

1. **Anunciada.** A versão que descontinua algo o lista no changelog em
   **Deprecated**, com o substituto e a versão que vai removê-lo.
2. **Continua funcionando.** A forma antiga continua funcionando, sem mudança,
   por pelo menos uma versão minor enquanto em `0.x` (`0.2` descontinua, `0.3`
   pode remover), e por pelo menos uma versão major a partir de `1.0.0`.
3. **Apontada onde você roda.** O `patternflow doctor` lista cada configuração
   ou pasta descontinuada que o projeto ainda usa, com o que usar no lugar.
4. **Removida** só na versão que o changelog indicou, em **Breaking**.

Superfícies experimentais (a tabela acima) podem mudar sem esse prazo; a
mudança continua no changelog.

## Ambientes suportados

| O quê | Suportado | Testado |
|---|---|---|
| Node.js | 20.12 em diante (`engines` no `package.json`) | 20, 22 e 24 no Linux, 22 no macOS, no CI a cada push |
| Sistema operacional | Linux e macOS | CI como acima |
| Windows | Melhor esforço: rode no WSL, em um container ou em uma session na nuvem | Fora do CI |
| Git | 2.30 em diante | A versão dos runners do CI |
| Claude Code | Versões atuais. O kit usa `-p`, `--output-format json`, `--permission-mode bypassPermissions`, `--model`, `--effort`, `--add-dir`, `--resume`, `--session-id`, `--settings`, `--max-budget-usd` e os hooks `PreToolUse`, `PostToolUse` e `Stop` | Os testes usam um binário substituto; um run real é conferido à mão antes de uma versão ([releasing.md](releasing.md)) |
| Outras CLIs de código | Pelo provider `command`, sem hooks ([providers.md](providers.md)) | Um binário substituto nos testes |

Uma versão do Node.js só sai desta tabela em uma versão minor, anunciada como
uma descontinuação, depois do fim da vida dela.

## Versões do formato de config e migrações

Cada arquivo de config traz `schemaVersion` (ausente significa 1). Um
PatternFlow que encontra um `schemaVersion` mais novo do que o que ele lê se
recusa a iniciar e diz isso, em vez de ignorar em silêncio chaves que ele não
conhece.

Quando um formato muda, as release notes dão os passos, e as formas antigas
continuam funcionando por pelo menos uma versão minor sempre que possível.

### 0.1.0 (schemaVersion 1)

| Antes | Agora | Ação |
|---|---|---|
| `claudeBin` | `provider: { "id": "claude", "bin": ... }` | Opcional: `claudeBin` ainda é lido |
| Nomes de modelo `opus`, `sonnet`, `haiku` | Tiers `strong`, `balanced`, `fast` | Opcional: os nomes antigos são aliases dos tiers |
| Sem `schemaVersion` | `"schemaVersion": 1` | Opcional: ausente significa 1 |
| Pasta do projeto `.ai-factory/` (o kit antes de ser o PatternFlow) | `.patternflow-ai-factory/` | Obrigatório: `patternflow migrate` (abaixo) |

### Consertar e atualizar: `patternflow repair`

Os arquivos do kit dentro de um projeto podem faltar ou ficar desatualizados:
um protocolo apagado, um engine vendorizado copiado pela metade, ou
simplesmente um projeto cuja estrutura foi montada por um PatternFlow mais
antigo. Depois de atualizar o PatternFlow, ou quando o `doctor` falha em um
arquivo do kit que falta, rode na raiz do repositório:

```bash
patternflow repair --dry-run
```

```bash
patternflow repair
```

| O quê | O que o `repair` faz |
|---|---|
| Um arquivo do kit que a estrutura deveria ter e está faltando | Escreve de novo |
| Os arquivos do próprio kit: os protocolos (`LANES.md`, `UNATTENDED-L3.md`, `EVENT-SCHEMA.md`, `CONTROL-PROTOCOL.md`), o template de task, um engine vendorizado em `kit/` | Substitui pela versão instalada |
| Agentes e skills de pipeline diferentes dos do kit | Lista e mantém os seus; `--all` substitui também |
| Seus documentos, standards, backlog, registry e valores de config | Nunca são tocados; um arquivo de config só é escrito quando falta |
| `.claude/agents` | Escrito de novo a partir de `.patternflow-ai-factory/agents` |

Ele aplica o que a versão instalada traz, como um patch; não baixa nada.
Atualize primeiro o PatternFlow, depois rode o repair em cada projeto.

### A partir do kit antigo (`.ai-factory/`)

Um projeto que rodava o kit antes de ele ser o PatternFlow muda com um
comando, na raiz do repositório:

```bash
patternflow migrate --dry-run
```

```bash
patternflow migrate
```

Ele monta uma estrutura nova do PatternFlow e copia para ela só o que é do
próprio projeto:

| Levado de `.ai-factory/` | Vem do PatternFlow |
|---|---|
| `docs/`: documentos de produto, arquitetura, API, UX e standards; `TODO.md`, `DONE.md`, planos, specs, archive | Os protocolos do kit (`LANES.md`, `UNATTENDED-L3.md`, `EVENT-SCHEMA.md`, `CONTROL-PROTOCOL.md`) e o template de task |
| `templates/`: o pattern registry; quando os lados dele são pastas do repositório (`frontend`, `backend`), viram `repos.primary.areas` | Os agentes que o PatternFlow traz, as skills de pipeline, prompts, hooks, o driver |
| Os agentes próprios do projeto (os que o PatternFlow não traz), `e2e-recovered/` (como `e2e/`), `context-packs/`, `history/` | |
| `loop/`: journals, estatísticas de lane, lane gates e os casos de gate rotulados | |
| As configurações do `loop.config.json` que mantêm o sentido: milestones, modelos, caps, limites, o módulo de decisão e os ajustes dele, os caminhos de leitura do próprio projeto | Os caminhos do `loop.config.json` (eventos, controle, os caminhos de leitura do kit) |
| Do factory config antigo: project, scope, comandos de verificação, tamanhos e referências de custo das lanes, documentos de standards. O arquivo antigo fica em `history/old-kit/` | O resto do `factory.config.json` |

Dentro dos arquivos levados, os comandos antigos viram os do PatternFlow
(`node .ai-factory/loop/lib/lint-new.mjs` vira `patternflow lint-new`, e assim
por diante) e todo caminho `.ai-factory` é reescrito. O `--rewrite-refs` faz o
mesmo nos outros arquivos versionados do repositório (`CLAUDE.md`,
`package.json`, skills; nunca no app antigo `.ai-factory-ide`). O
`.claude/agents` sai do git, porque agora é escrito por máquina. Depois rode
`patternflow doctor`, revise, faça o commit e apague a pasta antiga
(`git rm -r .ai-factory`). O `migrate` nunca a altera nem a apaga. Para
sessions na nuvem, acrescente `--vendor`.

Dois formatos mudaram e não são convertidos: os estados de task `FUTURO` e
`CANCELADA` são `FUTURE` e `CANCELLED`, e as novas entradas do DONE têm no
máximo 6 linhas (as antigas ficam como estão e vão para o archive por
`done.maxLines`). O que não mudou: `priority:`, uma linha `milestone: <name>`
na task e os estados `waiting-owner` e `owner-in-progress`, que o loop nunca
escolhe.

## Concorrência

| O quê | Regra |
|---|---|
| Drivers por projeto | Um. O driver pega `.patternflow-ai-factory/loop/state/run.lock` (seu pid); um segundo driver sai. Um lock deixado por um processo morto é assumido |
| Comandos de controle | Vários escritores, um leitor. Um escritor cria `<ms>-<cmd>-<uid>.json.tmp` e o renomeia, então o driver nunca lê meio arquivo; o driver aplica e apaga cada arquivo em ordem de nome |
| State do run (`state.json`) | Escrito só pelo driver, de forma atômica (arquivo temporário, depois rename). Um arquivo que não faz parse interrompe o driver, e a mensagem diz o que fazer |
| Eventos | Acrescentados uma linha por vez pelo driver e pelo hook de eventos; os leitores toleram uma última linha parcial |
| Dashboard | Lê arquivos do projeto; escreve só comandos de controle e `~/.patternflow/projects.json` |
| Dois projetos | Independentes: cada um tem seu próprio lock, state e pasta de controle |

## O que é mantido, e por quanto tempo

| Dado | Onde | Mantido |
|---|---|---|
| Journal e ledger de eventos de cada run | `.patternflow-ai-factory/loop/journal/` (git) | Para sempre, como o resto do histórico; remova runs antigos apagando seus arquivos em um commit |
| Stream de eventos ao vivo | `.patternflow-ai-factory/state/events/current.ndjson` (ignorado) | Esvaziado no início de todo run |
| State do run, gates, configurações das sessions | `.patternflow-ai-factory/loop/state/`, `gates/` (ignorado) | Até ser apagado; pode ser apagado com segurança entre runs |
| Estatísticas das lanes | `.patternflow-ai-factory/loop/lane-stats.json` (git) | Toda amostra, uma por task concluída; apague amostras antigas para esquecê-las |
| Registros dos runs em outras máquinas | branch `patternflow-records` | Até a branch ser apagada ou resetada |
| Transcrições das sessions | A pasta da própria CLI de código (Claude Code: `~/.claude/projects`) | Enquanto a CLI as mantiver; exportadas para a branch de registros só com `records.transcripts` |
