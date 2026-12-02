# FAQ

[English](../faq.md) | **Português (Brasil)**

**O PatternFlow está pronto para produção?**
Não. Ele é experimental (`0.x`). É usado para construir projetos reais, mas seus
formatos ainda podem mudar ([stability.md](stability.md)) e seus guards são de
melhor esforço. Rode-o em um ambiente descartável ([security.md](security.md)).

**Ele só funciona com o Claude?**
O Claude Code é o default e o mais completo. Qualquer CLI de código que leia um
prompt pelo stdin pode rodar as sessions por meio do provider `command`
([providers.md](providers.md)); alguns guards passam então a rodar depois da
session em vez de antes de cada tool call.

**Ele chama alguma API de modelo por conta própria?**
Não. Cada session é um run da CLI de código, com o login ou a chave da própria
CLI. A única API que o kit chama é a do módulo de decisão opcional
(`decisions.laneRouter`), desligado por default.

**Quanto custa um run?**
O que as sessions custam no seu provider. O driver registra o custo de cada
session quando a CLI o reporta, mantém uma referência por lane
(`lane-stats.json`), avisa em 80 % de um limite de run e para nos limites que
você definir (`caps.*`). Tasks pattern e mechanical são as baratas: esse é o
objetivo do registry.

**O que é uma lane?**
Quanta liberdade uma task recebe. `mechanical`: nenhuma decisão. `pattern`:
copia um exemplar do registry e aplica um delta. `novel`: o pipeline completo,
com um gate em que uma pessoa confirma. Veja o README e o `LANES.md`.

**O que é somente leitura em um run, e por quê?**
Os arquivos do kit dentro do projeto: tudo em `.patternflow-ai-factory/`,
exceto os registros das tasks, ou seja, config, agentes, regras e protocolos.
As sessions não podem alterar as regras sob as quais rodam; o owner as altera
entre um run e outro. É isso que "o kit é somente leitura" quer dizer nestes
docs.

**Posso usá-lo em um projeto existente?**
Sim. `patternflow init` no repositório, depois preencha os docs do produto, os
standards, os comandos de verify e o backlog, e registre os patterns que o
código já tem. O `patternflow doctor` diz o que está faltando. Um projeto no
kit antigo (`.ai-factory/`) roda `patternflow migrate` no lugar
([stability.md](stability.md)).

**Posso começar um projeto do zero?**
Escolha blocks na página Box do dashboard (layouts, UI, backend com suas
layers de segurança) e a sua stack; eles viram entradas `seed` que as primeiras
tasks constroem ([packs/README.md](../../packs/README.md), em inglês).

**Funciona no Windows?**
Não foi testado. O código trata caminhos e processos do Windows, mas o CI roda
só em Linux e macOS, e os testes do driver usam recursos de shell POSIX.
Relatos e correções são bem-vindos.

**Onde estão os meus runs?**
Em `.patternflow-ai-factory/loop/journal/` (journal e ledger de eventos por run), e na
branch `patternflow-records` para runs feitos em outras máquinas. A view Runs
do dashboard lista os dois.

**Como vejo o dashboard de um run em uma session na nuvem?**
Peça por ele naquela session. Nenhum navegador alcança o `patternflow serve`
lá, então a skill `patternflow-dashboard` (instalada pelo
`patternflow init --vendor`, por enquanto só no Claude Code) publica o mesmo
dashboard como um Artifact privado: um snapshot que só mostra, atualizado
quando você pede ou por um timer
([running.md](running.md#em-uma-session-na-nuvem)). Na sua máquina, os runs
daquela session aparecem depois de **Fetch history from remotes**.

**Como vejo ele funcionando sem montar um projeto?**
`npm run demo` em um clone: um projeto descartável com um run gerado, no
dashboard.
