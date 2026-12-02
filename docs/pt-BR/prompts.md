# Prompts e instruções dos agentes

[English](../prompts.md) | **Português (Brasil)**

O que o driver diz a cada session, como o Sr. PE, a session do pipeline e os
agentes passam o trabalho uns aos outros, e as regras de escrita por trás
desse texto. Leia antes de mudar um prompt ou um agente, ou de escrever o seu.

Os prompts e as definições dos agentes são escritos em inglês, pelos motivos
em [languages.md](languages.md). Esta página é só a explicação, traduzida.

## Quem fala com quem

O conhecimento segue em um só sentido. Só o Sr. PE lê a visão do produto e a
política de decisão; todos depois dele leem o plano e os arquivos da task.

1. **Driver para o Sr. PE.** O driver inicia o Sr. PE uma vez
   (`srpe-bootstrap`) e retoma a mesma session para cada plano (`srpe-plan`)
   e cada escalonamento (`srpe-gate`). O Sr. PE nunca escreve código.
2. **Sr. PE para o driver.** O Sr. PE escreve o arquivo de plano
   (`docs/20-tasks/plans/<task>.md`) e responde com uma caixa de resposta `LOOP-PLAN`: a
   task, as subtasks, a lane, os arquivos que a task pode ler.
3. **Driver para a session da task.** O driver inicia uma session nova por
   task ou subtask, com o prompt da lane dela: `task-start` (novel: roda a
   skill do pipeline), `pattern-task` ou `mechanical-task`. Quando o plano não
   traz uma lane utilizável, o roteador de fallback (`router`) escolhe uma
   antes.
4. **Session da task para os agentes.** Na lane novel a session roda a skill
   do pipeline e é o orchestrator: ela despacha `task-orchestrator`,
   `feature-spec`, os builders, `e2e-verifier`, `diff-reviewer` e
   `docs-scribe`, uma fase cada. Todo despacho começa com o mesmo bloco de
   brief (abaixo), depois o texto da task.
5. **De volta.** Um agente devolve só o resultado. Uma questão que ninguém
   previu vira um bloco de escalonamento no arquivo ativo, nunca uma pergunta
   no chat; a session para com `NEEDS_DECISION` e o driver a passa para o
   Sr. PE (`srpe-gate`). A session termina com uma caixa de resposta `LOOP-RESULT`, que o
   driver lê.

Os papéis e as duas caixas de resposta estão especificados em
[`UNATTENDED-L3.md`](../../template/docs/50-standards/UNATTENDED-L3.md); os
campos de lane, em [`LANES.md`](../../template/docs/50-standards/LANES.md).

## Os prompts

Os templates ficam em [`engine/prompts/`](../../engine/prompts).

| Prompt | Enviado para | Quando |
|---|---|---|
| `_conventions` | toda session (veja abaixo) | na frente de cada prompt |
| `srpe-bootstrap` | Sr. PE | uma vez, quando a session dele começa: o que ler, as regras, responder `READY` |
| `srpe-plan` | Sr. PE | a cada unidade de trabalho: escolher a task, dividi-la, decidir a lane e o nível de CI ([ci.md](ci.md)), escrever o plano |
| `srpe-gate` | Sr. PE | uma task escalou uma decisão |
| `srpe-resume-limit` | Sr. PE | depois de um limite de uso da conta |
| `router` | o roteador de fallback | o plano não traz uma lane utilizável |
| `task-start` | session da task, lane novel | iniciar uma task ou subtask pela skill do pipeline |
| `pattern-task` | session da task, lane pattern | copiar um exemplar existente |
| `mechanical-task` | session da task, lane mechanical | aplicar o item do TODO ao pé da letra, sem design |
| `adhoc-task` | session da task | uma mudança pedida diretamente (`--direct-change-adhoc`), sem plano, sem Sr. PE |
| `task-resume-limit` | session da task | depois de um limite de uso ou de um teto da session |
| `task-resume-failed` | session da task | depois de uma session que falhou |
| `task-resume-decided` | session da task | o Sr. PE respondeu o escalonamento |
| `task-resume-parked` | session da task | a decisão foi estacionada para o owner: fechar como bloqueada |
| `task-close` | session da task | a task parou antes de o fechamento rodar |
| `task-lane-fallback` | session da task (fragmento) | anexado quando uma tentativa pattern ou mechanical parou e a task vai para outra lane |
| `provider-note` | session da task (fragmento) | anexado quando a CLI de código não tem subagentes: siga você mesmo os arquivos dos agentes |
| `smoke` | uma session de teste | `patternflow run --smoke` |

## O que todo prompt compartilha

O `_conventions.md` vai na frente de cada prompt, então toda session recebe as
mesmas regras de execução sem que cada prompt as repita:

- **Saída enxuta.** Sem preâmbulo, sem repetir o pedido, sem resumo do que
  foi lido, sem elogios, sem narrar as chamadas de ferramenta. Artefatos vão
  para arquivos; a resposta traz só o que o driver lê.
- **Modo silencioso.** Sem narração; reportar só o necessário, curto, nada
  dito duas vezes.
- **O kit é só leitura** durante uma execução, e os procedimentos dele são
  seguidos.
- **Sem push.** Os merges ficam locais; o owner faz o push.
- **Só branches de task**; nunca commit na branch base.
- **Caminhos absolutos** em tudo o que é escrito para outra session ou
  agente: briefs, planos, specs, arquivos ativos, Context Packs.
- **Commits assinados** quando a assinatura está ligada ([signing.md](signing.md)):
  o git já está configurado com a política `task` do projeto; a mensagem termina
  com as linhas dela.
- **O brief dos subagentes.** Todo despacho de agente começa com este bloco:
  ```
  Workspace: primary <root>, secondary <secondary>, kit <kit>.
  Start with `cd <root>`; never search outside these repos.
  Task files: plan <path>, active <path>, spec <path or "none">, manifest <path> (e2e-verifier only).
  ```
  Só os arquivos de que a fase do agente precisa.
- **O lint gate** e **o escopo de verificação**: checagens com escopo uma vez,
  uma amostra e2e por task, nunca a suíte inteira.

Exceções: o prompt `router` vai sem ele (só classifica), e os dois fragmentos
são anexados a um prompt que já o tem.

## Definições dos agentes

Os agentes não recebem um prompt do driver nem o `_conventions.md`. Cada um
lê a própria definição, em `.claude/agents/`, mais o brief. Por isso os
arquivos dos agentes repetem as regras de silêncio e concisão: a repetição é
proposital, não uma duplicata a remover.

Todo agente é feito a partir de
[`template/agents/_TEMPLATE.md`](../../template/agents/_TEMPLATE.md):

| Seção | O que contém |
|---|---|
| `Workspace` | todo caminho no agente e no brief é absoluto (a cópia de runtime é escrita para a máquina); um arquivo que falta é reportado, nunca procurado |
| `ROLE` | uma frase: o único domínio de decisão do agente |
| `CONTRACT` | o trabalho, os blocks que pode usar, os arquivos exatos que lê, os caminhos que pode escrever, segurança, o que nunca deve fazer, o que devolve. "none" é uma decisão, não uma lacuna |
| `NEVER` | restrições negativas, inclusive o que devolver ao orchestrator |
| `ALWAYS` | regras positivas que podem ser conferidas |
| `EXECUTION` | trabalhar em silêncio entre o contexto e o resultado; falar uma vez, na saída ou quando uma decisão é necessária |
| `OUTPUT` | o resultado e nada mais; tabela ou lista em vez de parágrafo |
| `CHECKLIST` | autoconferência antes de responder |

## As regras de escrita

| Regra | Onde | Por quê |
|---|---|---|
| Saída enxuta, modo silencioso | `_conventions`, `EXECUTION` e `OUTPUT` de cada agente | Narração custa tokens a cada turno e ninguém lê; o driver lê só as caixas de resposta |
| Contexto fechado | o brief, `CONTRACT`, o hook da allow-list de leitura | Um agente lê os arquivos que recebe e nada mais; quando falta um, para com `NEEDS_CONTEXT` e o caminho em vez de procurar ou adivinhar |
| Um só decisor | `task-start`, `srpe-gate`, `DECISION-POLICY.md` | As sessions nunca perguntam; uma decisão não prevista é escalada para o Sr. PE, ou estacionada para o owner |
| Restrições negativas | `NEVER` em cada agente | O que não pode acontecer muda mais o resultado do que o que deve |
| Um trabalho por agente | `ROLE`, `CONTRACT` | Um domínio estreito mantém o contexto pequeno e a saída conferível |
| Respostas legíveis por máquina | `LOOP-PLAN`, `LOOP-RESULT`, `READY` | O driver lê a resposta; texto livre em volta é desperdício |
| Copiar o que existe | `pattern-task`, o registry, o `ALWAYS` do template | Replicar um pattern que já está no código é mais barato e seguro do que projetar |
| Inglês, curto, cada regra uma vez | tudo | [languages.md](languages.md); [CONTRIBUTING.md](CONTRIBUTING.md) |

## Mudar um prompt em um projeto

- **Substituir um template.** Coloque um arquivo de mesmo nome em
  `.patternflow-ai-factory/loop/prompts/`, por exemplo
  `loop/prompts/task-start.md`. O arquivo do projeto vence. Substituir o
  `_conventions.md` muda o que toda session recebe.
- **Por configuração.** `lanes.pattern.prompt` e `router.prompt` no factory
  config recebem o caminho de um arquivo de prompt para a lane pattern e para
  o roteador de fallback.
- **Placeholders.** O driver preenche os placeholders `{{name}}`. Sempre
  disponíveis: `{{kit}}` (a pasta `.patternflow-ai-factory`), `{{root}}`
  (repo primário), `{{secondary}}` (repo secundário, ou vazio), `{{base}}`
  (branch base), `{{cli}}` (o comando `patternflow`), `{{project}}`. Cada
  prompt recebe também os seus, como `{{task}}`, `{{subtask}}` ou
  `{{escalation}}`; veja o template de mesmo nome no engine. Um placeholder
  que o driver não preenche fica no texto como está.
- **Atualizações.** Um prompt substituído deixa de receber as mudanças do
  engine nele. Depois de atualizar o kit, compare com o novo em
  `engine/prompts/`.
- **Agentes.** Edite `.patternflow-ai-factory/agents/` e rode
  `patternflow sync-agents`; crie um com `patternflow new-agent <name>`.

Para melhorar os prompts do próprio kit, veja
[CONTRIBUTING.md](CONTRIBUTING.md): texto para agentes é produto, mantenha
curto e diga cada regra uma vez.
