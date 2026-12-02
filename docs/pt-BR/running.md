# Executando o kit

[English](../running.md) | **Português (Brasil)**

## Local

```bash
patternflow doctor
```

```bash
patternflow run --once
```

`run --once` executa uma task e para; use-o primeiro. `run` sem flag
continua até a session de planejamento informar que não há nada elegível, um
milestone ser atingido ou um limite ser alcançado. `patternflow run --help` lista
todas as flags.

Quando uma task fica retida em um lane gate, o driver imprime o relatório.
Responda com `patternflow gate-answer <task> confirmed`, ou com uma lane e sua
justificativa, e o run continua (ou execute de novo, se ele tiver
encerrado).

## Como plugin do Claude Code

Instale o plugin (veja o README). Em uma session:

- `/patternflow:init` configura o kit no repositório;
- `/patternflow:run-loop` inicia o driver em segundo plano, repassa os lane
  gates para você no chat e informa os resultados das tasks;
- `/patternflow:dashboard` inicia a interface web.

O plugin coloca `patternflow` no PATH da session. As dependências opcionais
dele são instaladas pelo Claude Code a partir do lockfile.

## Em uma session na nuvem

Sessions na nuvem não carregam plugins instalados na sua máquina. Use o modo
skill:

```bash
patternflow init --vendor
```

Faça commit de `.patternflow-ai-factory/` e `.claude/skills/` (`.claude/agents/` é
escrita por máquina e não é versionada pelo git). Na session na nuvem, as skills
`run-loop`, `init`, `dashboard` e `patternflow-dashboard` ficam então
disponíveis como skills do projeto, e a CLI é
`node .patternflow-ai-factory/kit/bin/patternflow.mjs`.

Nenhum navegador alcança um servidor dentro da máquina da session, então o
`patternflow serve` é para um run local ou um container. Em uma session na
nuvem, peça o dashboard e a skill `patternflow-dashboard` o publica como um
Artifact privado: as mesmas páginas e dados, escritos pelo
`patternflow serve --snapshot <arquivo>` como uma página única e
autossuficiente. É um snapshot: tão atual quanto a última atualização, e só
mostra. Rodar, pausar e responder a um gate continuam no chat. O `--vendor`
instala essa skill; o plugin e um `init` simples não. Por enquanto ela existe
só para o Claude Code.

Para publicar o trabalho concluído a partir da nuvem, faça você mesmo o push
das branches de task depois da revisão, ou forneça um script publicador por
meio de `FACTORY_PUBLISH_TASK`.

## Segurança

- Sessions iniciadas pelo driver rodam com `--permission-mode bypassPermissions`.
  Os hooks injetados limitam leituras à allow-list, negam escritas no kit,
  negam `git push`, `--no-verify` e runs de lint do repositório inteiro, e
  negam commits na branch base. Para comandos de shell incomuns, eles são de
  melhor esforço.
- O driver nunca faz push de código. Com `records.publish: "push"`, ele faz
  push de uma branch, `patternflow-records`, que contém só registros dos
  runs (veja abaixo). Uma session que faça push de qualquer coisa é
  registrada no journal como violação de protocolo.
- Use um ambiente descartável e um repositório que você consiga restaurar: o
  threat model, as credenciais e o isolamento estão em
  [security.md](security.md), e um exemplo de container em
  [`examples/container`](../../examples/container).
- O dashboard faz bind em `127.0.0.1`, exige o token em toda chamada à API e
  recusa outros nomes de host e escritas de outra origin. Fazer bind em outro
  endereço expõe o controle do loop para aquela rede.

## Registros dos runs entre máquinas

Depois de cada task e quando um run termina, o driver publica o
journal do run, seu ledger de eventos e as estatísticas de lane na branch
`patternflow-records`. A branch é montada sem tocar na working tree, na branch
atual ou na branch base, e não contém código. Um dashboard em outra máquina
mostra esses runs depois de "Fetch history".

| `records.publish` | Efeito |
|---|---|
| `push` (default do template) | Faz commit na branch de registros e push dela |
| `commit` | Faz commit na branch de registros, nunca push |
| `off` | Nada é publicado |

`records.transcripts` adiciona a árvore de cada session do run, para que a
view Sessions do dashboard funcione para runs feitos em outro lugar:

| Valor | O que é exportado |
|---|---|
| `off` (default) | Nada |
| `calls` | Prompts, tool calls, arquivos, erros, tempos, tokens; sem saída de comandos |
| `full` | O mesmo, mais a saída de comandos |

Formatos comuns de credenciais são mascarados nos dois. Prompts e caminhos de
arquivo continuam incluídos, então ative só em um repositório cujos leitores
possam vê-los.

## Testes

```bash
npm test
```

Os testes do driver rodam o driver real contra repositórios git temporários e
um binário `claude` substituto; eles não fazem chamadas de rede.
