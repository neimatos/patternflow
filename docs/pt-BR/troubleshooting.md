# Solução de problemas

[English](../troubleshooting.md) | **Português (Brasil)**

Comece com `patternflow doctor`: ele verifica o Node, os arquivos do projeto, os
dois arquivos de config contra seus schemas, a CLI de código, os repositórios,
o registry, os packs e a stack.

| Mensagem ou sintoma | Causa | O que fazer |
|---|---|---|
| `no .patternflow-ai-factory folder found` | Fora de um projeto | `cd` para dentro do repositório, ou passe `--project <dir>`; `patternflow init` para um novo |
| `.../loop/loop.config.json is missing` | O kit não foi inicializado | `patternflow init` |
| O `doctor` falha em um arquivo do kit que falta, ou o `kit/` vendorizado está incompleto | Um arquivo do kit foi apagado, ou a estrutura do projeto foi montada por um PatternFlow mais antigo | `patternflow repair` ([stability.md](stability.md)) |
| `schemaVersion N is newer than this PatternFlow reads` | A config foi escrita por um kit mais novo | Atualize o PatternFlow |
| `loop.config matches its schema` falha no doctor | Uma chave tem o tipo ou o valor errado | O detalhe cita a chave (`$.records.publish: must be one of ...`); veja [configuration.md](configuration.md) |
| `model provider: ... not found on PATH` | A CLI de código não está instalada, ou `provider.bin` / `provider.command` cita outro comando | Instale a CLI ou corrija a configuração ([providers.md](providers.md)) |
| `another loop driver (pid N) is running` | Um driver detém o lock do run | Deixe-o terminar, ou `patternflow control pause` e espere, ou encerre esse processo; um lock deixado por um processo morto é assumido automaticamente |
| `state.json is not valid JSON` | O state do run foi danificado | Mova `.patternflow-ai-factory/loop/state/state.json` para outro lugar e comece de novo; TODO, DONE, planos e journals mantêm o registro |
| `LANE GATE PENDING <task>` | Uma task novel espera o owner | Responda na view Gates do dashboard ou com `patternflow gate-answer <task> confirmed` |
| O run dorme com `usage limit` | A conta atingiu seu limite | Ele retoma sozinho depois do horário de reset; passado `usageLimitMaxWaitMinutes`, a task é estacionada |
| `not in English yet: ...` | O módulo de tradução está ativo e há texto seu sem tradução | `patternflow translate`, revise o diff, faça o commit ([languages.md](languages.md)) |
| Uma task foi estacionada | Tentativas, limites ou um verify que falhou | A linha do journal e o arquivo da task em `active/` dizem o motivo; `patternflow control retry <task>` |
| `protocol violation: ... kit file` | Uma session alterou o kit | Ele foi restaurado (outras CLIs) ou negado (Claude Code). Leia a session no journal; restrinja o contexto da task se isso se repetir |
| `protocol violation: session pushed` | Uma session rodou `git push` | Inspecione a branch remota; proteja a branch base no remoto |
| Dashboard: `missing or wrong token` | A página foi aberta sem `?t=<token>` | Use o link que o `patternflow serve` imprime; o token está em `~/.patternflow/dashboard.token` |
| Dashboard: `unknown host` | Aberto por um nome diferente de localhost enquanto o bind é em `127.0.0.1` | Abra `http://127.0.0.1:<port>`; para acesso remoto use um túnel SSH |
| Dashboard: o link não abre em uma session na nuvem | Nenhum navegador alcança um servidor dentro da máquina da session | Use lá a skill `patternflow-dashboard`, ou o `patternflow serve --snapshot <arquivo>` e publique o arquivo ([running.md](running.md#em-uma-session-na-nuvem)) |
| Snapshot: `This is a snapshot: it only shows` | Um botão que roda, pausa, responde a um gate ou faz fetch foi usado em um snapshot | Peça no chat da session; a skill `run-loop` age pela CLI |
| Snapshot: `Not in this snapshot` | O run ou a session é mais antigo que os que vão completos | Escreva o snapshot de novo com `--runs` ou `--sessions` maior |
| Faltam runs de outra máquina | Eles estão na branch de registros | View Runs, **Fetch history from remotes**; verifique `records.publish` naquela máquina |
| A view Tool calls está vazia | O provider não tem hooks, ou `events.emit_tool_calls` está desligado | Esperado com uma CLI que não seja o Claude Code ([providers.md](providers.md)) |

Ainda travado: abra uma issue com o comando, a saída e o `patternflow doctor`
(remova antes chaves e detalhes privados).
