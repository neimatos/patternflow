# Configuração

[English](../configuration.md) | **Português (Brasil)**

Um projeto tem dois arquivos de configuração. Ambos são JSON puro. Uma versão
`.yml` da configuração da factory e do pattern registry é aceita quando o pacote
opcional `yaml` está instalado.

## `.patternflow-ai-factory/loop/loop.config.json` (o driver)

| Chave | Significado | Default |
|---|---|---|
| `project` | Nome exibido em eventos e mensagens | nome da pasta |
| `provider` | A CLI de código que roda as sessions: `{ "id": "claude" }` ou `{ "id": "command", "command": [...] }`, com `models` associando tiers a ids de modelo. Veja [providers.md](providers.md) | Claude Code |
| `claudeBin` | Legado: o comando do Claude Code quando `provider.bin` não existe | `claude` |
| `repos.primary.name` | Id do repositório que contém `.patternflow-ai-factory` | `app` |
| `repos.secondary` | `{ name, root }` de um segundo repositório opcional, ou `null`. `root` é absoluto ou relativo ao repositório primário | `null` |
| `repos.primary.areas` | Um repositório em partes, como `{ "frontend": "frontend", "backend": "backend" }`: cada área é um lado do pattern registry (o `repo` das entradas e das unidades), com os caminhos relativos à pasta da área; o verify e o lint gate rodam por área, e o git continua por repositório. O `patternflow migrate` define isso quando os lados do registry antigo são pastas | nenhum |
| `git.baseBranch` | Branch de onde as tasks partem e para onde fazem merge | `main` |
| `milestones` | Lista ordenada de milestones do programa. Cada um para o loop até ser aprovado. Vazia desativa os gates de milestone | `[]` |
| `srpe.name` | O nome pelo qual o Sr. PE é chamado nos journals, nos relatórios de gate e no `doctor`, e que ele recebe; o `init` escolhe um, `patternflow srpe name <name>` muda | aleatório no `init` |
| `models.srpe`, `models.srpeEffort` | Session de planejamento (um tier, `strong`, `balanced` ou `fast`, ou um id de modelo) | `strong`, `medium` |
| `models.task`, `models.taskEffort` | Session de task da lane novel | `balanced`, `medium` |
| `caps.taskBudgetUsd`, `caps.runBudgetUsd`, `caps.srpeBudgetUsd` | Limites rígidos de custo; `null` significa nenhum | `null` |
| `caps.taskTimeoutMinutes` | Limite rígido de tempo por session de task | `240` |
| `maxAttemptsPerTask`, `maxTasksPerRun` | Limites do loop | `2`, `50` |
| `signing.enabled`, `.provider`, `.kinds` | Assinatura de commits: por tipo (`task`, `spec`, `kit`) o autor, quem assina e as linhas da mensagem; a política do próprio projeto ([signing.md](signing.md)) | `false`, `Claude <noreply@anthropic.com>`, a política padrão |
| `done.maxLines`, `done.keep` | Um `DONE.md` com mais linhas que isso tem as entradas mais antigas movidas para `docs/20-tasks/archive/DONE-<data>.md`, ficando as `keep` mais novas | `400`, `20` |
| `done.archiveAtMilestone` | Logo depois que um milestone é aprovado, move todas as entradas para `archive/DONE-<milestone>.md` | `true` |
| `usageLimitPollMinutes`, `usageLimitMaxWaitMinutes` | Espera por um limite de uso da conta | `30`, `480` |
| `decisions.laneRouter.enabled` | Liga o módulo de decisão (o Jev); `patternflow decisions on` ou `off` define. Desligado: toda task `novel` espera no lane gate | `false` na config que o `init` escreve; uma config sem a chave conta como ligado |
| `decisions.laneRouter.humanGate` | `true`: o lane gate está aberto, toda proposta `novel` aguarda o owner. `false` o fecha | `true` |
| `decisions.laneRouter.shadowAfterCases`, `laneFeedbackCases`, `allowUnattendedNovel` | Veja [unattended.md](unattended.md) | `10`, `10`, `false` |
| `decisions.laneRouter.gateConsole`, `gatePollSeconds` | Imprime no terminal um lane gate pendente; segundos entre as checagens da resposta dele | `true`, `15` |
| `decisions.laneRouter.calibrationDir` | Pasta dos casos rotulados | `.patternflow-ai-factory/loop/decisions/calibration` |
| `decisions.laneRouter.minCasesToClose` | Casos rotulados no lane gate antes de o gate poder fechar e tasks `novel` rodarem de forma não assistida; `0` remove o mínimo. Veja [unattended.md](unattended.md) | `100` |
| `decisions.laneRouter.*` | Modelo, timeouts, limiares de calibração (veja `LANES.md`) | |
| `records.publish` | `push`, `commit` ou `off`: publica os registros dos runs em uma branch própria | `off` quando a chave não existe; `push` no template |
| `records.branch`, `records.remote` | Para onde eles vão | `patternflow-records`, `origin` |
| `records.transcripts` | `off`, `calls` ou `full`: exporta também a árvore de cada session | `off` |
| `events.*`, `control.*` | Caminhos do stream de eventos e do canal de controle | em `.patternflow-ai-factory/` |
| `alwaysAllow` | Caminhos que toda session pode ler, relativos ao repositório primário | docs e configuração do kit |

Os modelos das lanes `pattern` e `mechanical` ficam na configuração da factory.
Cada agente traz seu próprio `model` e `effort` no frontmatter.

## `.patternflow-ai-factory/factory.config.json` (o projeto)

| Chave | Significado |
|---|---|
| `i18n` | Módulo de tradução: você escreve em `i18n.language`, os agentes leem inglês; `condense`, `files`, `outputs`, `glossary`, `onUntranslated`. Veja [languages.md](languages.md) |
| `project`, `scope` | Descritivas |
| `stack.frontend`, `stack.backend` | A stack do projeto, escolhida pelo owner: `null` até ser escolhida, `"none"` quando o projeto não tem esse lado, ou um objeto com `language` e `framework` (mais `build` no frontend; `orm` e `database` no backend). Os agentes trabalham só nessa stack. O PatternFlow não define nenhuma; o padrão sugerido é React, TypeScript e Vite, e NestJS, Prisma e PostgreSQL |
| `paths.features` | Pastas cuja árvore o roteador de fallback vê |
| `lanes.<lane>.model`, `.effort` | Modelo e esforço das sessions `pattern` e `mechanical` |
| `lanes.<lane>.max_files` | Diretriz de planejamento para arquivos novos |
| `lanes.<lane>.reference_seed` | Referência inicial de custo e tempo `{ usd, minutes }`; substituída pela média corrente assim que existem amostras |
| `lanes.pattern.always_allow` | Caminhos de leitura extras para toda session da lane pattern |
| `router.enabled`, `.model`, `.effort`, `.confidence_floor` | Roteador de fallback |
| `router.prompt`, `lanes.pattern.prompt` | Caminho de um arquivo de prompt que substitui o prompt `router` ou `pattern-task` do engine ([prompts.md](prompts.md)) |
| `router.tree`, `router.standards_docs` | O que o roteador de fallback lê |
| `verify.scoped.template` | Comando de verificação default de uma task pattern no repositório primário |
| `secondary_repo.verify.build`, `.test_scoped` | Verificação default do repositório secundário |
| `conventions.docs.<repo id>` ou `.default` | Documentos de standards indicados às sessions pattern |
| `events.emit_tool_calls`, `.emit_file_io`, `.emit_git` | O que o hook de eventos emite |
| `lint_new.rules.<area>` ou `.default` | Regras extras do ESLint que o lint gate aplica às linhas que a task alterou, por área (ou repositório), como `["@typescript-eslint/no-explicit-any: error"]`. Sem config de ESLint, o `lint-new` pula e avisa |
| `ci.critical`, `ci.workspaces`, `ci.defaultTier`, `ci.criticalTier` | Níveis de CI dos pull requests do loop: caminhos críticos, workspaces e seus comandos ([ci.md](ci.md)) |

Outras chaves do template (`pipelines`, `budgets`, `autonomy`, `control`, e
em cada lane `requires_exemplar`, `srpe` e `gates`) são lidas pelos agentes e
pipelines como documentação, não pelo driver.

## `.patternflow-ai-factory/design/tokens.json` (o estilo)

Todas as escolhas de estilo que os blocks de UI leem, no formato do Design
Tokens Community Group (`$value`, `$type`): cores por tema, tipografia,
bordas e raios, linhas e separadores, espaçamento, sombras e ícones.

| Grupo | Contém |
|---|---|
| `color.light`, `color.dark` | Os mesmos papéis nos dois temas: `background`, `surface`, `text`, `text-muted`, `border`, `separator`, `primary`, `primary-contrast`, `success`, `warning`, `danger`, `info` |
| `typography` | Famílias de fonte, tamanhos, pesos, alturas de linha |
| `border`, `line` | Larguras e raios de borda; largura e estilo do separador |
| `spacing`, `shadow` | A escala de espaçamento; elevação |
| `icon` | `library`, `style` e `size` |

As bibliotecas de ícones são só open source, e Material Icons (MUI) é o
default:

| `icon.library` | Pacote | Licença | Estilos |
|---|---|---|---|
| `mui` (default) | `@mui/icons-material` | MIT | filled, outlined, rounded, sharp, two-tone |
| `lucide` | `lucide-react` | ISC | outline |
| `heroicons` | `@heroicons/react` | MIT | outline, solid, mini, micro |
| `tabler` | `@tabler/icons-react` | MIT | outline, filled |
| `phosphor` | `@phosphor-icons/react` | MIT | thin, light, regular, bold, fill, duotone |
| `bootstrap` | `react-bootstrap-icons` | MIT | outline, fill |
| `iconoir` | `iconoir-react` | MIT | regular, solid |
| `radix` | `@radix-ui/react-icons` | MIT | outline |

O `patternflow doctor` verifica o arquivo. As sessions o leem, mas não podem
alterá-lo durante um run.

## Block packs

Os blocks com que um projeto começa: os do `packs/` do kit, mais os do
próprio projeto em `.patternflow-ai-factory/packs/<id>/pack.json` (o mesmo id substitui o
do kit). Formato e regras: [packs/README.md](../../packs/README.md) (em inglês).

## Variáveis de ambiente

| Variável | Efeito |
|---|---|
| `FACTORY_PROJECT_ROOT` | Raiz do repositório primário (no lugar de `--project` ou do diretório de trabalho) |
| `FACTORY_SECONDARY_ROOT` | Sobrescreve `repos.secondary.root` |
| `FACTORY_BASE_BRANCH` | Sobrescreve `git.baseBranch` |
| `FACTORY_LANE_GATE` | O lane gate para um run: `open` segura toda task `novel` para o owner, `closed` as deixa passar (só com o módulo de decisão ligado e depois de `minCasesToClose` casos) |
| `FACTORY_LANE_GATE_EXIT=1` | Encerra o run em um lane gate em vez de esperar |
| `OWNER_GIT_NAME`, `OWNER_GIT_EMAIL` | A identidade do owner nos commits de task e de spec ([signing.md](signing.md)); senão o git config |
| `GIT_SIGNING_KEY` | A chave secreta do owner, armored ou base64; senão `git config user.signingkey` |
| `PROVIDER_SIGNING_KEY` | A chave secreta do provider (`patternflow signing provider-key`). Desnecessária onde o git já assina como o provider, como em uma session do Claude Code na nuvem |
| `FACTORY_PUBLISH_TASK` | Caminho de um script publicador. Ele recebe `FACTORY_CI_TIER`, `FACTORY_CI_WORKSPACES`, `FACTORY_CI_REASON` e `FACTORY_CI_LABELS`, o nível de CI da task ([ci.md](ci.md)) |
| `TYPESAFE_API_KEY` | Chave do provider de decisão (ou coloque-a em `.patternflow-ai-factory/loop/.env`) |
| `FACTORY_PORT`, `FACTORY_HOST`, `FACTORY_TOKEN` | Porta, endereço de bind e token do dashboard |

O driver define as variáveis `FACTORY_*` que as sessions e os hooks leem
(`FACTORY_RUN_ID`, `FACTORY_TASK`, `FACTORY_LANE` e outras); veja
`EVENT-SCHEMA.md`.
