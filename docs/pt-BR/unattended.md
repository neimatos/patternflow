# Runs não assistidos

[English](../unattended.md) | **Português (Brasil)**

Até onde o loop pode ir sem você, como ele ganha mais autonomia e o que runs
reais mostraram.

## O que roda sem você, por lane

| Lane | Roda de forma não assistida | Por quê |
|---|---|---|
| `mechanical` | Sempre | Sem decisões: renomear, mover, boilerplate, com um verify automático |
| `pattern` | Sempre | A session copia um exemplar do registry e aplica um delta; sem exploração |
| `novel` | Só com o módulo de decisão ligado, depois da calibração (abaixo) | Parte da task não tem análogo no código: é a que mais pode dar errado e a mais cara |

Milestones e decisões que ninguém previu também param o loop: veja a seção
"Gates" do README.

## Como o trabalho `novel` ganha autonomia

O Sr. PE (a session de planejamento) propõe uma lane para cada task. O Jev, o
modelo de decisão da [TypeSafe](https://typesafe.ai) por trás do módulo
opcional lane-router, relê sozinho as mesmas evidências, sem ver a conclusão
do Sr. PE: a entrada do TODO, o plano, as partes e unidades, o delta, os
standards, o registry e quantas vezes tasks do mesmo formato voltaram de
`pattern` antes. Você ensina os dois, um gate de cada vez.

O módulo vem desligado por default: o `patternflow init` o explica e pergunta,
e `patternflow decisions on` o liga depois. **Sem ele, toda proposta `novel`
espera por você, seja qual for a configuração do gate abaixo**: o loop não
roda trabalho `novel` só com a leitura do Sr. PE. Os passos 1, 2 e 4 funcionam
sem o módulo, então os casos que você rotula antes de ligá-lo continuam
valendo.

Duas palavras usadas abaixo: o lane gate está **aberto** enquanto segura as
tasks `novel` para você, e **fechado** depois que você as deixa passar.

1. **Toda proposta `novel` espera no lane gate** (`humanGate: true`, o
   default). O relatório mostra as evidências do Sr. PE: proposta, motivo,
   unidades, consulta ao registry, verificações.
2. **Você concorda ou contradiz, com um motivo.** A sua resposta é final para a
   task e vira um caso rotulado.
3. **O Jev é calibrado com a sua resposta.** As perguntas, pesos e limites que
   você acrescenta nela (`parameters`, `weights`, `thresholds`) mudam o que o
   Jev pergunta e como as respostas dele são combinadas, e cada caso rotulado é
   reexecutado para medir quantas vezes o Jev e o Sr. PE concordam com você.
4. **O Sr. PE também aprende.** Os próximos planos dele trazem os seus últimos
   gates resolvidos (`laneFeedbackCases`, default 10): a proposta dele, a sua
   lane, o seu motivo.
5. **A leitura do Jev aparece a partir do caso 10** (`shadowAfterCases`). Antes
   disso ela é gravada, mas fica oculta, para que as suas primeiras respostas
   sejam suas e não ancoradas pelo modelo. Dali em diante cada relatório mostra
   as duas leituras lado a lado, com quantas vezes cada uma concordou com você.
6. **Depois de 100 casos rotulados** (`minCasesToClose`, default 100), com o
   módulo ligado, você pode fechar o gate: `humanGate: false`, ou
   `--lane-gate closed` para um run.
   Abaixo do mínimo, o driver mantém o gate aberto, seja o que for que você
   configurou, e o journal informa:
   `lane gate open (config asked closed, kept open until 100 labelled cases, now 12)`.

### Quantos casos

| Casos | O que muda |
|---|---|
| 1 a 9 | Toda task `novel` espera por você. A leitura do Jev é gravada em cada caso, mas não aparece, para que as suas primeiras respostas sejam suas |
| 10 (`shadowAfterCases`) | A leitura do Jev aparece em cada relatório do gate ao lado da do Sr. PE, com quantas vezes cada um concordou com você. Ele ainda não decide nada |
| 100 (`minCasesToClose`) | Você pode fechar o gate. O default é pensado para a segurança: até aí o Jev e o Sr. PE foram conferidos contra cem decisões suas |

Um projeto pode baixar o mínimo, por exemplo para 25 num benchmark cujos
projetos já têm patterns bem definidos; o gate então fecha com menos
evidência, e o benchmark informa isso. O `patternflow benchmark` mostra
quantas vezes o Jev e o Sr. PE acertaram a sua lane em cada faixa de 25
respostas (1 a 25, 26 a 50, 51 a 75, 76 a 100), que é a evidência para
escolher quando fechar o gate no seu projeto.

Com o gate fechado, o Jev confirma a lane do Sr. PE ou a substitui, com rigor
(uma task `novel` vira `pattern` só quando cada unidade corresponde a uma chave do
registry com confiança alta; uma task `pattern` vira `novel` só por um veto).
Quando o Jev não tem certeza, a task ainda espera por você, a menos que você
também defina `allowUnattendedNovel: true`; nesse caso ela roda `novel` de forma
não assistida e o journal a marca como `escalate`.

| Configuração (`loop.config.json`, `decisions.laneRouter`) | Significado | Default |
|---|---|---|
| `enabled` | Ativa o módulo (precisa de `TYPESAFE_API_KEY` e do opcional `@typesafe-ai/sdk`). `patternflow decisions on` ou `off` define | `false` na config que o `init` escreve; uma config sem a chave conta como ligado |
| `humanGate` | `true`: toda proposta `novel` espera por você | `true` |
| `minCasesToClose` | Casos rotulados antes de o gate poder fechar; `0` remove o mínimo | `100` |
| `shadowAfterCases` | Casos antes de a leitura do Jev aparecer no gate | `10` |
| `laneFeedbackCases` | Gates resolvidos que o Sr. PE vê em cada plano | `10` |
| `allowUnattendedNovel` | Com o gate fechado, rodar `novel` quando o Jev não tem certeza, em vez de esperar | `false` |

Confira a chave e o serviço antes de um run longo: `npm run smoke:live`, ou o
workflow manual **Live smoke test** no CI. O protocolo em detalhe:
[LANES.md](../../template/docs/50-standards/LANES.md).

## Milestones: muitas tasks, uma aprovação

Um milestone agrupa as tasks de uma superfície do produto. Quando o spec dele é
escrito antes das tasks, o loop pode rodar o milestone inteiro sem você:

1. **Escreva primeiro o spec do milestone**: em
   `.patternflow-ai-factory/docs/00-product/DECISION-POLICY.md` seção 3, o milestone e a
   condição observável que completa a superfície dele; o que a superfície
   precisa fazer, nos docs do produto; depois as tasks dele no `TODO.md`.
2. **Liste os milestones em ordem** no `loop.config.json`:
   `"milestones": ["tenant-panel", "marketplace"]`.
3. **Rode o loop.** O Sr. PE planeja só tasks do milestone atual. Quando não
   resta nenhuma, ele escreve `.patternflow-ai-factory/loop/journal/MILESTONE-<nome>.md`
   (tasks fechadas com os commits, itens estacionados, o que o próximo milestone
   precisa) e o loop para.
4. **Aprove** com `patternflow run --approve <name>`, ou com uma linha
   `Status: approved` nesse arquivo, e o próximo milestone começa.

Um milestone que precisa de uma branch própria até fechar roda com
`--target-base-branch <base>-<name>`: as tasks dele partem dessa branch, fazem
merge nela e são publicadas nela, enquanto a branch base guarda só os registros.

## O que runs reais mostram

O PatternFlow foi construído nos projetos de produção do autor. Os números
abaixo vêm dos journals e ledgers de eventos dos runs de um deles, feitos com
o kit como ele era antes deste release independente; os nomes das tasks ficam
de fora.

| Medida | Valor |
|---|---|
| Runs com ledger de eventos (23 de setembro a 9 de novembro de 2026) | 190 |
| Tasks fechadas nesses runs | 119 |
| Lane gates respondidos | 103 |
| Run não assistido contínuo mais longo | Cerca de 15 horas, 4 tasks planejadas pelo Sr. PE, 6 unidades fechadas, sem gate e sem passo do owner |
| Mais unidades fechadas em um run não assistido | 19 subtasks de uma task em 3,3 horas, sem session com falha |

O custo dos primeiros runs não aparece: aquele driver contava de novo o total
acumulado de uma session retomada a cada retomada, o que o atual não faz.
Qualquer projeto pode produzir os próprios números: o `patternflow benchmark`
lê o ledger de eventos de cada run (a árvore de trabalho e a branch de
registros, então os runs feitos numa session na nuvem contam depois do fetch)
e imprime uma seção em Markdown pronta para publicar: tasks fechadas por lane
com custo e minutos, sessions, tokens, lane gates e decisões escaladas,
resultados de verificação e o run mais longo sem parar para o owner. Os nomes
das tasks ficam de fora. O `--since <data>` limita o período, e o `--json` dá
os números crus. As views Runs e Timing do dashboard mostram o mesmo por run.

## Antes de deixá-lo sozinho

- Rode em um ambiente descartável ([security.md](security.md)).
- Defina os limites: `caps.taskBudgetUsd`, `caps.runBudgetUsd`, `caps.taskTimeoutMinutes`.
- Deixe o gate juntar os casos com você presente; a maior parte do valor está
  nos seus motivos.
- Leia o journal dos primeiros runs não assistidos; uma task estacionada diz o
  porquê.
