<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/patternflow-logo-dark.svg">
    <img src="docs/images/patternflow-logo-light.svg" alt="PatternFlow" height="64">
  </picture>
</h1>

**A Fábrica de Software com IA guiada por patterns**

Workflows guiados por patterns para agentes de codificação: os agentes constroem copiando e reusando o que já existe.
O Claude Code por default; qualquer CLI de código como configuração.

[English](README.md) | **Português (Brasil)**

[![CI](https://github.com/neimatos/patternflow/actions/workflows/ci.yml/badge.svg)](https://github.com/neimatos/patternflow/actions/workflows/ci.yml)
[![Situação: experimental](https://img.shields.io/badge/status-experimental-orange.svg)](docs/pt-BR/stability.md)
[![Licença](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Versão](https://img.shields.io/badge/version-0.1.0-informational.svg)](CHANGELOG.md)
[![Node](https://img.shields.io/badge/node-%3E%3D20.12-brightgreen.svg)](package.json)
[![Dependências](https://img.shields.io/badge/required%20dependencies-0-brightgreen.svg)](package.json)
[![Plugin do Claude Code](https://img.shields.io/badge/Claude%20Code-plugin-d97757.svg)](docs/pt-BR/running.md)
[![Qualquer CLI de código](https://img.shields.io/badge/providers-Claude%20Code%20%7C%20any%20CLI-informational.svg)](docs/pt-BR/providers.md)
[![PRs são bem-vindos](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](docs/pt-BR/CONTRIBUTING.md)
[![Código de conduta](https://img.shields.io/badge/code%20of%20conduct-read-ff69b4.svg)](docs/pt-BR/CODE_OF_CONDUCT.md)

[![Stars](https://img.shields.io/github/stars/neimatos/patternflow?style=social)](https://github.com/neimatos/patternflow/stargazers)
[![Issues](https://img.shields.io/github/issues/neimatos/patternflow)](https://github.com/neimatos/patternflow/issues)
[![Último commit](https://img.shields.io/github/last-commit/neimatos/patternflow)](https://github.com/neimatos/patternflow/commits)
[![Contribuidores](https://img.shields.io/github/contributors/neimatos/patternflow)](https://github.com/neimatos/patternflow/graphs/contributors)

[Origem](#origem) · [O que ele oferece](#o-que-ele-oferece) · [Sr. PE](#o-sr-pe) · [Gates](#gates-onde-um-humano-decide) · [Como executar](#três-formas-de-executar) · [Dashboard](#dashboard) · [Documentação](#documentação) · [Contribuir](#como-contribuir)

![Um run no dashboard do PatternFlow: tasks, sessions, agentes e suas tool calls](docs/images/run.png)

</div>

> **Experimental.** O PatternFlow roda agentes de codificação de forma não assistida. Seus
> formatos ainda podem mudar ([estabilidade](docs/pt-BR/stability.md)) e seus
> guards são de melhor esforço: rode-o em um ambiente descartável
> ([segurança](docs/pt-BR/security.md)).

O PatternFlow transforma um backlog em código commitado por meio de pipelines
de agentes de codificação de finalidade única, com ou sem supervisão. O kit foi feito para
consumir poucos tokens: cada agente recebe um contexto pequeno e específico, copia um pattern
que já existe em vez de inventar outro e responde de forma concisa, sem resumos extensos ou repetitivos.

## Origem

Eu criei o PatternFlow para uso pessoal. No início, ainda explorando o uso de
agentes de codificação, e com um orçamento limitado, apenas uma assinatura do
Claude no plano Pro, o objetivo principal era economizar tokens. Então, quando
o limite semanal começou a bater ainda no meio da semana, mudei para o plano
Max, e economizar tokens deixou de ser o foco. O que eu queria era controlar e
fazer parte do processo junto com a IA: ajudá-la a afunilar o foco no escopo de
trabalho, em vez de deixá-la pensar livremente, supor e decidir sozinha e
acabar transformando o workflow em um chat sem fim, com resumos e detalhes
desnecessários. Por isso o kit define um objetivo claro e deixa o raciocínio
pesado para o que é realmente importante, em vez de gastar tokens com tarefas
rotineiras (planos, specs, telas) feitas do zero e sem limites.

O kit evoluiu a cada projeto que desenvolvi com ele; cada regra, guard e gate
existe porque uma task específica exigiu. Esta versão é o mesmo harness, só que
em um release independente e isolado, para que desenvolvedores mais
experientes e especializados possam usá-lo, avaliá-lo e melhorá-lo.

Para os desenvolvedores menos experientes, ou aqueles que ainda não arranham o
inglês, o kit foi criado deliberadamente para usar o inglês como a língua de
comunicação com a IA. Primeiro, por preferência pessoal, pois aprendi a
desenvolver nos anos 2000 lendo livros e documentação em inglês, então todos os
meus códigos são em inglês. Segundo, e mais importante, porque os modelos são
treinados majoritariamente em inglês, uma língua de estrutura gramatical enxuta,
em que a maioria dos verbos tem 4 ou 5 formas (o verbo "to be" tem 8), diferente
de línguas latinas como o português, em que um verbo regular passa de 50 formas
simples de conjugação. Isso por si
só mostra como um prompt em português, mesmo na forma mais simples, terá uma
verbosidade alta comparada ao inglês, e isso tem impacto direto na performance
e certamente no consumo de tokens.

Para saber mais, e para escrever no seu idioma enquanto os agentes recebem
inglês: [Idiomas](docs/pt-BR/languages.md).

Status: v0.1.0, a primeira versão pública.

## O que ele oferece

| Parte | O que faz |
|---|---|
| **Pattern registry** | Um índice único dos patterns de implementação do seu código (exemplares, instâncias, arquivos, slots, verificação). As tasks são construídas copiando um exemplar e aplicando um delta. |
| **Lanes** | Toda task roda como `mechanical`, `pattern` ou `novel`. A lane define o modelo, o esforço e os gates. |
| **Gates** | Pontos em que o loop espera uma pessoa. Toda task `novel` fica retida no lane gate até o owner confirmá-la. |
| **Agentes** | Cinco agentes centrais (`task-orchestrator`, `feature-spec`, `e2e-verifier`, `diff-reviewer`, `docs-scribe`), seis agentes de blocks que constroem e revisam os blocks dos packs (`layout-builder`, `crud-builder`, `form-builder`, `api-integrator`, `backend-builder`, `backend-reviewer`) e os builders que você define a partir de um template. |
| **Pipelines** | Skills que executam uma task fase por fase, um agente por fase, com gates. |
| **Driver do loop** | Executa o backlog de forma não assistida: uma session nova da CLI de código por task (o Claude Code por default, [qualquer CLI](docs/pt-BR/providers.md) como configuração), uma session de planejamento que escolhe a lane, branches por task, retomada após limites de uso e hooks que mantêm as sessions dentro do seu escopo. |
| **Tradução** | Escreva o backlog e os docs do produto no seu idioma; eles são traduzidos para o inglês e condensados uma vez, então cada session lê menos tokens. Opcional, experimental ([docs/pt-BR/languages.md](docs/pt-BR/languages.md)). |
| **Dashboard e API** | Uma página web e uma API HTTP sobre runs, eventos ao vivo, tasks, lane gates, o pattern registry e métricas de tool calls por agente. |

## O Sr. PE

**Sr. PE** significa Senior Principal Engineer.

- **O que ele era.** Quando concebi o kit, eu queria um agente acima do
  `task-orchestrator`: aquele com autoridade sobre as decisões técnicas, mas
  fora do workflow, sem nunca alterar código nem executar nada. O único papel
  dele era analisar, escrever o spec, planejar e passar o trabalho para o
  orchestrator. A persona era a de um senior principal engineer, com as
  habilidades para gerir o trabalho e o poder de tomar as decisões que definem
  o resultado, e era ele quem fazia valer a visão do produto e a política de
  decisão.
- **O que ele virou.** À medida que o kit evoluiu, ele deixou de ser um agente
  e passou a fazer parte do próprio loop: uma session de planejamento que
  atravessa as tasks. Ele lê o backlog, o `PRODUCT-VISION` e o
  `DECISION-POLICY`, planeja cada task, propõe a lane dela e a passa para o
  `task-orchestrator`. O nome ficou.
- **Por que ele importa.** É o único lugar onde as decisões são tomadas. Toda
  outra session cumpre um contrato; uma questão que ninguém previu vai para o
  Sr. PE, que responde pela política de decisão ou estaciona a task para você.
  Manter as decisões em um único papel, longe das mãos que constroem, é o que
  deixa o resto do loop rodar sem palpites, e as propostas de lane dele são o
  que o lane gate, e o Jev, aprendem a conferir.
- **Dê um nome a ele.** O `patternflow init` dá a ele o nome de um personagem
  de José de Alencar, o romancista de Fortaleza: Iracema, Peri, Ubirajara, Ceci
  e outros dos romances dele sobre o Ceará e o Brasil. Mude com
  `patternflow srpe name <name>`; journals, relatórios de gate e o `doctor`
  passam a chamá-lo por esse nome, e a própria session fica sabendo dele.

## Gates: onde um humano decide

Não assistido não quer dizer sem supervisão. O loop para e espera o
owner nos pontos em que um palpite errado custa mais caro:

- **O lane gate segura toda task `novel`.** Uma task é `novel` quando
  parte dela não tem pattern nem análogo no código, então é o trabalho com
  mais chance de dar errado e o mais caro de executar. Por default o loop não
  a inicia: ele escreve um relatório com a lane proposta, os motivos, as
  unidades e a consulta ao pattern registry, e espera. O owner confirma a lane
  ou escolhe outra, justificando, pelo dashboard ou com
  `patternflow gate-answer`. Tasks `pattern` e `mechanical` rodam sem
  esperar.
- **Milestones** param o loop até o owner aprová-los.
- **Decisões que ninguém previu** nunca são chutadas por uma session de
  task. Elas vão para a session de planejamento, que decide pela política de
  decisão do projeto ou estaciona a task para o owner.

Cada resposta no lane gate é registrada como um caso. O Sr. PE vê as suas
últimas respostas nos próximos planos. O gate vem ligado por default
(`decisions.laneRouter.humanGate`) e não pode ser fechado antes de 100 casos
rotulados (`minCasesToClose`).

### Jev, a segunda leitura

Rodar trabalho `novel` de forma não assistida exige uma segunda leitura da
lane, independente, e esse é o papel do módulo de decisão opcional: o **Jev**,
um modelo de decisão da [TypeSafe](https://typesafe.ai). O Jev lê as mesmas
evidências que o Sr. PE, sem ver a conclusão dele, e é calibrado com as suas
respostas no gate. A leitura dele aparece no gate a partir da sua 10ª
resposta, então você o vê aprender antes de ele decidir qualquer coisa.
Depois de 100 respostas você pode fechar o gate, e aí uma task `novel` roda
de forma não assistida quando o Jev confirma a lane do Sr. PE. Um projeto pode
baixar esse mínimo, como num benchmark, sabendo que ali o Jev está menos
calibrado.

O módulo vem desligado por default. O `patternflow init` explica o que ele faz
e pergunta se você quer ligá-lo; o `patternflow decisions` mostra o mesmo
texto depois, e `patternflow decisions on` ou `off` muda. Ele precisa de uma
API key da TypeSafe. Sem o módulo, toda task `novel` espera por você, seja
qual for a configuração do gate. Como o loop ganha essa autonomia, como
milestones agrupam muitas tasks em uma aprovação, e o que runs reais
mostraram: [docs/pt-BR/unattended.md](docs/pt-BR/unattended.md).

## Requisitos

- Node.js 20.12 ou mais recente
- Uma CLI de código no PATH: o Claude Code (`claude`) por default, ou outra
  definida como [provider](docs/pt-BR/providers.md)
- git

O kit não tem dependências obrigatórias. Duas são opcionais: `yaml` (só se
você mantiver a configuração ou o pattern registry em `.yml`) e `@typesafe-ai/sdk` (só
para o módulo de decisão opcional lane-router; a versão 0.7 precisa do Node.js
22 ou mais novo, e comprime os requests a partir do Node.js 22.15).

## Experimente primeiro

```bash
git clone https://github.com/neimatos/patternflow && cd patternflow && npm run demo
```

Um projeto descartável com um backlog, três blocks escolhidos e um run gerado,
no dashboard em `http://127.0.0.1:4390/?t=demo`. Nenhum modelo é chamado;
Ctrl+C o apaga.

## Três formas de executar

### 1. Linha de comando

```bash
npm install -g @patternflow/cli
```

O pacote é o `@patternflow/cli`; o comando que ele instala é o `patternflow`.
Com o Bun: `bun add -g @patternflow/cli` (o comando continua rodando no Node.js).
Para rodar sem instalar: `npx @patternflow/cli` ou `bunx @patternflow/cli`. A partir do
repositório, em vez do registry: `npm install -g github:neimatos/patternflow`.

Depois, na raiz do seu projeto:

```bash
patternflow init
```

```bash
patternflow doctor
```

```bash
patternflow run --once
```

### 2. Plugin do Claude Code

```bash
claude plugin marketplace add neimatos/patternflow
```

```bash
claude plugin install patternflow@patternflow
```

O plugin adiciona o comando `patternflow` à session e três skills:
`/patternflow:init`, `/patternflow:run-loop` e `/patternflow:dashboard`.

### 3. Modo skill, sem instalar nada (sessions na nuvem, CI)

```bash
patternflow init --vendor
```

Isso copia o motor para `.patternflow-ai-factory/kit/` e as skills do kit para
`.claude/skills/`. Faça o commit dos dois e qualquer session que abrir o
repositório poderá executar o kit com `node .patternflow-ai-factory/kit/bin/patternflow.mjs`.
Ele também instala a skill `patternflow-dashboard`, que mostra o dashboard a
partir de uma session na nuvem como um Artifact privado
([docs/pt-BR/running.md](docs/pt-BR/running.md#em-uma-session-na-nuvem)).

## Dashboard

```bash
patternflow serve
```

O comando imprime um link que carrega um token de acesso. Um único dashboard
atende vários projetos; troque entre eles no cabeçalho. Para cada projeto ele
mostra:

- **Box:** um card por block dos packs, com preview nos design tokens do
  próprio projeto, a situação de cada block no projeto, as suas opções e
  layers, um preview ao vivo das opções de layout (lado e modo da sidebar,
  top bar, uma ou duas colunas, ltr ou rtl), e a stack do projeto (ou a sugestão enquanto não é escolhida);
- **Runs:** todos os runs do loop, deste checkout e de todas as branches
  do repositório, de modo que runs feitos em outra máquina ou em uma
  session na nuvem aparecem depois de um fetch;
- **Timing:** minutos por task nas últimas tasks, em colunas empilhadas
  por fase, em que a altura é o total da task, e um gráfico de Gantt das
  fases de um run, para ver qual task e qual fase consumiram o tempo;
- **Live:** o stream de eventos do run em andamento;
- **Sessions:** todas as sessions do Claude Code abertas no projeto nesta
  máquina, como uma árvore dos seus subagentes, com comandos, leituras e
  escritas de arquivos, erros e tempos;
- **Tasks, Gates, Patterns, Tool calls:** o backlog, os lane gates pendentes
  com um formulário de resposta, o pattern registry e as métricas de
  tool calls por agente, ferramenta e session;
- **Docs:** os documentos do kit por tema, lidos dentro do dashboard. Um `?`
  à direita das abas abre os que tratam da página em que você está, e o ícone
  de globo no cabeçalho alterna entre inglês e português.

Ele pode iniciar um run e pausar, retomar ou interromper um em
andamento. O tema é escuro por default, com uma opção clara. A porta default é a
4321 (`--port`). Veja
[docs/pt-BR/web-api.md](docs/pt-BR/web-api.md).

O `serve` é para um run local ou um container. Na session na nuvem de um
provider nenhum navegador o alcança: lá o
`patternflow serve --snapshot <arquivo>` escreve o mesmo dashboard como uma
página única e autossuficiente, que só mostra, e a skill
`patternflow-dashboard` a publica como um Artifact privado (por enquanto só no
Claude Code; [docs/pt-BR/running.md](docs/pt-BR/running.md#em-uma-session-na-nuvem)).

| | |
|---|---|
| **Projects**: vários repositórios em um só lugar ![Lista de projetos](docs/images/projects.png) | **Patterns**: o pattern registry e a situação de cada pattern ![Pattern registry](docs/images/patterns.png) |
| **Sessions**: uma session como árvore dos seus subagentes ![Árvore da session](docs/images/session.png) | **Tool calls**: por agente, ferramenta e session, com as falhas ![Métricas de tool calls](docs/images/tool-calls.png) |

**Box**: os blocks com que um projeto começa, com preview nos design tokens do próprio projeto

![A página Box: cards de blocks com preview ao vivo, a stack e a busca](docs/images/box.png)

**Timing**: para onde o tempo foi, por task e por fase

![Minutos por task empilhados por fase e o gráfico de Gantt de um run](docs/images/timing.png)

As capturas de tela mostram dados de demonstração. A interface do dashboard
e a linha de comando estão em inglês; só a página Docs tem versão em português.

## O que o `init` cria

```
.patternflow-ai-factory/
  factory.config.json     lanes, roteador, comandos de verificação, convenções
  agents/                 definições dos agentes (fonte da verdade)
  docs/00-product/        visão do produto e política de decisão
  docs/10-architecture/   limites entre módulos
  docs/20-tasks/          TODO.md, DONE.md, template de task, planos, arquivos ativos, archive/
  docs/30-api/            contrato da API
  docs/40-ux/             os seus documentos de UX (vazia)
  docs/50-standards/      as suas normas e os protocolos do kit
  templates/features.json o pattern registry
  design/tokens.json      escolhas de estilo: cores, texto, bordas, linhas, ícones
  checklists/  context-packs/  e2e/
  loop/                   loop.config.json, journals, estatísticas por lane, gates, state do run
  state/                  eventos ao vivo e comandos de controle (não versionados pelo git)
.claude/agents/           cópia dos agentes usada em tempo de execução (não versionada pelo git)
.claude/skills/           os pipelines
```

Depois disso você escreve a visão do produto, a política de decisão, os seus
standards, os comandos de verificação e o backlog. O kit não os inventa.

## Comandos

| Comando | Para que serve |
|---|---|
| `init` | Monta a estrutura do kit em um repositório, depois explica o módulo de decisão e pergunta se você quer ligá-lo |
| `migrate` | A partir do kit antigo (`.ai-factory/`): uma estrutura nova, levando os documentos do projeto, os registros das tasks, o pattern registry e os registros do loop ([docs/pt-BR/stability.md](docs/pt-BR/stability.md)) |
| `repair` | Conserta uma instalação quebrada, ou leva um projeto para a versão instalada depois de uma atualização: arquivos do kit que faltam são escritos de novo, os arquivos do próprio kit são substituídos, os seus ficam como estão ([docs/pt-BR/stability.md](docs/pt-BR/stability.md)) |
| `decisions [on\|off]` | O que o módulo de decisão (o Jev) faz e se ele está ligado; `on` ou `off` muda |
| `srpe [name <name>]` | Mostra o nome do Sr. PE, ou dá a ele um novo |
| `doctor` | Verificações antes de executar |
| `status` | Driver, gates pendentes, último run |
| `run` | Executa o loop não assistido (`run --help` lista as opções) |
| `control <cmd>` | Pausar, retomar, encerrar, pular, tentar de novo, aprovar, iniciar uma task |
| `gate-answer` | Responde a um lane gate pendente |
| `serve` | Dashboard e API HTTP |
| `projects` | Lista, adiciona ou remove os projetos que o dashboard atende |
| `sync-agents` | Escreve o `.claude/agents` a partir do `.patternflow-ai-factory/agents`, com caminhos absolutos para esta máquina |
| `signing` | Quem assina o quê, quais chaves foram encontradas; `provider-key` cria a chave do provider ([docs/pt-BR/signing.md](docs/pt-BR/signing.md)) |
| `commit --kind task\|spec\|kit` | Um commit fora do loop com o autor, a chave e a linha de mensagem do tipo |
| `new-agent <name>` | Cria um agente a partir do template |
| `validate-registry` | Verifica o pattern registry |
| `ci` | No CI do projeto: o nível do pull request, subido pelo diff, e os comandos dele ([docs/pt-BR/ci.md](docs/pt-BR/ci.md)) |
| `translate` | Com o módulo de tradução ativo: passa as suas entradas do TODO e docs para o inglês, condensadas, guardando os originais |
| `packs` | Lista, verifica ou mostra os blocks com que um projeto começa |
| `lint-new <repo>` | Faz o lint apenas das linhas que a branch da task alterou |
| `benchmark` | Números para publicar sobre os runs do projeto: tasks por lane, custo, tempo, tokens, gates; sem os nomes das tasks ([docs/pt-BR/unattended.md](docs/pt-BR/unattended.md)) |
| `verify-records` | Confere que o journal e o ledger de eventos de cada run não mudaram desde o fim do run ([docs/pt-BR/security.md](docs/pt-BR/security.md)) |
| `history <T-ID>` ou `--module <name>` | As entradas do DONE de uma task ou de um módulo, do `DONE.md` e do arquivo morto |

## Estrutura do repositório

| Pasta | Conteúdo | Guia (em inglês) |
|---|---|---|
| `engine/` | Driver do loop, hooks, bibliotecas, prompts, módulos de decisão | [engine/README.md](engine/README.md) |
| `bin/` | A linha de comando `patternflow` | [bin/README.md](bin/README.md) |
| `server/` | Dashboard web e API HTTP | [server/README.md](server/README.md) |
| `skills/` | Skills do plugin do Claude Code | [skills/README.md](skills/README.md) |
| `cloud-skills/` | Skills para a session na nuvem de um provider, instaladas pelo `init --vendor` | [cloud-skills/README.md](cloud-skills/README.md) |
| `template/` | O que o `init` copia para um repositório | [template/README.md](template/README.md) |
| `packs/` | Catálogos de blocks com que um projeto começa | [packs/README.md](packs/README.md) |
| `docs/` | Arquitetura, configuração, execução, API | [docs/pt-BR/README.md](docs/pt-BR/README.md) (em português) |
| `test/` | Testes das operações da CLI | |

## Documentação

- [docs/pt-BR/architecture.md](docs/pt-BR/architecture.md): como as partes se encaixam e o loop passo a passo
- [docs/pt-BR/configuration.md](docs/pt-BR/configuration.md): os dois arquivos de configuração, chave por chave
- [docs/pt-BR/running.md](docs/pt-BR/running.md): uso local, como plugin e na nuvem
- [docs/pt-BR/signing.md](docs/pt-BR/signing.md): quem é autor e quem assina cada commit, e de onde vêm as chaves
- [docs/pt-BR/ci.md](docs/pt-BR/ci.md): níveis de CI planejados pelo Sr. PE, subidos pelo diff, suítes completas só na promoção
- [docs/pt-BR/unattended.md](docs/pt-BR/unattended.md): o que roda sem você, como o trabalho `novel` ganha autonomia, milestones, evidências de runs reais
- [docs/pt-BR/providers.md](docs/pt-BR/providers.md): o Claude Code ou outra CLI de código; tiers de modelo
- [docs/pt-BR/security.md](docs/pt-BR/security.md): threat model, isolamento, credenciais, restauração
- [docs/pt-BR/stability.md](docs/pt-BR/stability.md): o que é estável, versões, migrações, concorrência
- [docs/pt-BR/web-api.md](docs/pt-BR/web-api.md): a API HTTP
- [docs/pt-BR/prompts.md](docs/pt-BR/prompts.md): os prompts e as instruções dos agentes, quem passa o trabalho para quem, as regras de escrita
- [docs/pt-BR/languages.md](docs/pt-BR/languages.md): por que os agentes leem inglês, o custo em tokens de outros idiomas, o módulo de tradução
- [docs/pt-BR/faq.md](docs/pt-BR/faq.md) e [docs/pt-BR/troubleshooting.md](docs/pt-BR/troubleshooting.md)
- [schemas/](schemas): JSON Schemas dos arquivos de config, dos eventos, dos comandos de controle e das entradas do registry
- [docs/pt-BR/CONTRIBUTING.md](docs/pt-BR/CONTRIBUTING.md), [SECURITY.md](SECURITY.md) e [CHANGELOG.md](CHANGELOG.md) (em inglês)
- Os protocolos sob os quais um projeto roda ficam em inglês, porque são lidos
  pelos agentes, em [template/docs/50-standards](template/docs/50-standards):
  [LANES.md](template/docs/50-standards/LANES.md),
  [UNATTENDED-L3.md](template/docs/50-standards/UNATTENDED-L3.md),
  [EVENT-SCHEMA.md](template/docs/50-standards/EVENT-SCHEMA.md) e
  [CONTROL-PROTOCOL.md](template/docs/50-standards/CONTROL-PROTOCOL.md)

A documentação é escrita primeiro em inglês. Em caso de divergência, vale a
versão em inglês.

## Roadmap

O que está planejado, e pontos de partida para começar a contribuir:

- **Capturar todas as sessions com hooks**, e não só as que o loop inicia, para
  que o dashboard fique ao vivo em qualquer session do Claude Code em um projeto.
- **Tasks em paralelo no loop**: um git worktree por task, para tasks
  cujos planos tocam arquivos diferentes.
- **Agentes em paralelo no dashboard**: uma lane por agente em um gráfico de tempo.
- **Transporte ao vivo a partir de sessions na nuvem**: um relay opcional, além
  da branch de registros.
- **Módulo de decisão**: uma verificação de disponibilidade bem visível,
  rótulos vindos do resultado das tasks em vez de opiniões, pesos ajustados
  e um segundo provider.
- **Escolher blocks na página Box**: escolher ali os primeiros blocks do
  projeto e a sua stack, editar os tokens de estilo e transformar as escolhas
  em entradas seed e tasks no backlog.
- **Mais providers, testados**: configurações de `provider` que funcionem para
  outras CLIs de código, e seus hooks quando uma CLI os oferece.
- **Mais testes unitários para os módulos do driver** em `engine/run/`, além
  dos runs de ponta a ponta que os cobrem.
- **Windows no CI**.

## Como contribuir

Contribuições de qualquer tamanho são bem-vindas: um relato de bug, uma frase
mais clara em um prompt, um starter pack para a sua stack ou um dos itens do
roadmap.

1. Leia o [guia de contribuição](docs/pt-BR/CONTRIBUTING.md) para a
   preparação do ambiente, os testes, as poucas regras que mantêm o kit pequeno
   e uma lista de boas primeiras contribuições.
2. Abra uma issue antes de uma mudança grande, para combinar o desenho primeiro.
3. Envie um pull request para `main` com testes do que você mudou.

Espera-se que todas as pessoas que participam sigam o
[Código de Conduta](docs/pt-BR/CODE_OF_CONDUCT.md).

### Contribuidores

Obrigado a todas as pessoas que contribuíram. A lista completa está na
[página de contribuidores](https://github.com/neimatos/patternflow/graphs/contributors).

## Segurança

O loop não assistido inicia sessions de código com os pedidos de permissão
desativados. Com o Claude Code, os hooks limitam o que uma session lê e escreve,
negam `git push` e mantêm o kit somente leitura. Com outra CLI nada é
verificado antes de um comando rodar: um push e uma mudança no kit são
encontrados depois da session, e o que uma session lê não é limitado. Em
qualquer caso, os guards são de melhor
esforço, não um sandbox. Execute o loop em um container ou em outro ambiente
descartável, em um repositório que você consiga restaurar, e revise as branches
antes de fazer o push. Threat model, credenciais e passos de restauração:
[docs/pt-BR/security.md](docs/pt-BR/security.md). Reporte uma vulnerabilidade de
forma privada: [SECURITY.md](SECURITY.md) (em inglês).

## Licença

Apache-2.0. Veja [LICENSE](LICENSE) e [NOTICE](NOTICE).

---

<p align="center"><small>Feito em Fortaleza, Ceará - Brasil (Terra da Luz <img src="docs/images/icon-beach.png" alt="praia" height="18"> e Capital da Rapadura <img src="docs/images/icon-rapadura.png" alt="rapadura" height="18">)</small></p>
