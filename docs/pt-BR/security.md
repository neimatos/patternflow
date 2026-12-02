# Segurança

[English](../security.md) | **Português (Brasil)**

O PatternFlow é experimental. Ele roda agentes de codificação de forma não assistida: uma
session lê e escreve código, roda comandos de shell e chama um modelo, sem
nenhuma pessoa aprovando cada passo. Os guards deste kit reduzem erros; eles não
tornam segura uma session não confiável. **O isolamento vem de onde você o
roda.**

## Threat model

| Ativo | O que pode dar errado | O que o kit faz | O que você faz |
|---|---|---|---|
| Sua máquina e seus arquivos | Uma session roda um comando nocivo ou lê arquivos fora do projeto | Claude Code: leituras limitadas à allow-list da task, escritas no kit negadas, Bash arriscado negado (hooks, melhor esforço). Outras CLIs: nada é verificado antes de um comando rodar, e o que uma session lê não é limitado | Rode em um container, VM ou session na nuvem que contenha só o projeto |
| Suas credenciais | Uma session lê uma chave e a imprime, faz commit dela ou a envia para fora | Claude Code: arquivos de segredo e variáveis de credencial são negados à session (hooks). Credenciais são mascaradas em eventos, journals e transcrições. A chave do provider de decisão é removida do ambiente das sessions | Dê ao ambiente só as chaves de que o run precisa, com o escopo mais estreito; nunca coloque chaves no repositório nem em prompts |
| O repositório | Uma session reescreve o histórico, faz push ou altera as regras do kit para contorná-las | Nenhum push a partir das sessions (negado, ou reportado); commits na branch base negados; o kit é somente leitura (negado, ou restaurado depois da session); toda mudança fica em uma branch de task | Proteja a branch base no remoto; revise antes do merge; mantenha um remoto a partir do qual você consiga restaurar |
| A rede | Uma session baixa e roda código, ou envia dados para fora | Nada na session. O [`examples/container`](../../examples/container) tem uma rede fechada com um proxy de saída que só permite os hosts listados | Permita só os hosts de que o trabalho precisa (package registry, API do modelo, remoto git) |
| O dashboard | Outra pessoa controla o loop ou lê dados dos runs | Bind em `127.0.0.1`; um token em toda chamada à API (comparado em tempo constante); escritas exigem o token em um header e a própria origin da página; outros nomes de host recusados (DNS rebinding); nenhum recurso externo; security headers estritos | Mantenha o bind default. Para acessá-lo de outro lugar, use um túnel SSH, não `--host 0.0.0.0` |
| Seu budget | Uma session entra em loop e gasta | Limite de tempo por session, limites de custo por task e por run (quando a CLI reporta custo), tentativas por task, tasks por run | Defina `caps.*`; acompanhe os primeiros runs |
| Prompt injection | Um texto no repositório, em uma issue ou em uma dependência manda a session fazer outra coisa | O contrato da task: contexto estreito, escritas declaradas, uma caixa de resposta com o resultado, que o driver verifica; trabalho novel para em um gate. O que uma instrução injetada poderia tentar (ler segredos, sair da allow-list, fazer push, alterar o kit) é negado pelos hooks, e o `test/injection.test.mjs` confere cada caso | Não rode o loop sobre conteúdo em que você não confia |

## Rode em um ambiente descartável

Use um destes:

- uma session de código na nuvem (ela é criada para o run e descartada depois);
- um container: veja [`examples/container`](../../examples/container), que
  também tem uma rede fechada cuja única saída é um proxy que só permite os
  hosts listados;
- uma máquina virtual ou uma conta de usuário separada com acesso só ao projeto.

Em todos os casos:

1. Clone o repositório do zero. Não monte sua pasta home.
2. Dê a ele só as variáveis de ambiente de que o run precisa.
3. Limite a rede de saída ao remoto git, ao package registry e ao provider do
   modelo.
4. Faça push só de fora da session, depois da revisão. Com
   `records.publish: "push"`, o driver faz push de uma branch,
   `patternflow-records`, que contém registros dos runs e nenhum código.

## Credenciais

| Credencial | Usada por | Escopo |
|---|---|---|
| Provider do modelo (login do Claude Code ou API key, ou a chave de outra CLI) | As sessions | O plano ou a chave mais estreita que o provider oferece; um limite de gasto na conta |
| Remoto git | `git fetch` no driver, a branch de registros | Leitura para o fetch; escrita em `patternflow-records` só se os registros forem enviados por push. Uma deploy key ou um token fine-grained só deste repositório |
| `TYPESAFE_API_KEY` (módulo de decisão opcional) | Só o driver | Removida do ambiente de toda session |
| Um snapshot do dashboard (`serve --snapshot`) | Quem tiver o arquivo, ou a página em que ele for publicado | Sem token: o arquivo é o dado. Formatos comuns de credenciais são mascarados e `--no-output` deixa a saída de comandos de fora; publique-o de forma privada |
| Token do dashboard | Seu navegador | Gerado por máquina, guardado em `~/.patternflow/dashboard.token` com modo 600 |

Nunca faça commit de `.patternflow-ai-factory/loop/.env` (o template o ignora). Troque uma
chave que apareceu em um journal ou em uma transcrição mesmo que ela tenha sido
mascarada: o mascaramento é de melhor esforço.

## O que os guards cobrem

Com o Claude Code (hooks antes de cada tool call):

- leituras fora da allow-list da task são negadas, inclusive por `../` ou por
  um link simbólico que leve para fora dela;
- credenciais nunca são lidas: arquivos de segredo (`.env`, `.env.*` exceto
  templates como `.env.example`, chaves e certificados, `.npmrc`, `.netrc`,
  `~/.ssh`, `~/.aws` e outras pastas de credenciais) são negados a Read, Glob
  e Grep mesmo dentro da allow-list, e comandos Bash que citam um deles,
  expandem uma variável de credencial (`$..._KEY`, `$..._TOKEN`,
  `$..._SECRET`...) ou imprimem o ambiente inteiro (`env`, `printenv`,
  `export -p`) são negados;
- escritas no kit (`.patternflow-ai-factory/` fora dos registros da task, `.claude/`,
  `.github/`, `.husky/`) são negadas;
- `git push` em qualquer forma (inclusive `git -C <dir> push`),
  `--no-verify`, lint do repositório inteiro e commits em branches protegidas
  são negados;
- toda tool call é registrada.

Com outra CLI ([providers.md](providers.md)), só depois da session:

- um arquivo do kit que a session alterou é restaurado, um novo é removido;
- um commit que tocou o kit, ou um push, é reportado como violação.

Cada violação é um evento (`violation`) e uma linha no journal. Nada disso é um
sandbox: um comando de shell pode fazer coisas que os guards não analisam.

## Restaurar e reiniciar

| Situação | O que fazer |
|---|---|
| Uma task deu errado | Apague a branch da task (`fix/`, `feature/`, ... `/<task id>`); a branch base não foi tocada. `patternflow control retry <task>` a roda de novo |
| O state do run está confuso | Pare o driver, apague `.patternflow-ai-factory/loop/state/` (state do run, ignorado pelo git) e comece de novo. Planos, journals e o registry estão no git |
| A session do Sr. PE se perdeu ou está desatualizada | `patternflow run --reset-srpe` |
| Uma violação foi reportada | Leia a linha do journal; inspecione a branch e o `git reflog`; reverta a partir do remoto se necessário |
| Você desconfia dos registros de um run | `patternflow verify-records`: todo run sela o seu journal e o seu ledger de eventos quando termina (SHA-256, encadeado ao selo do run anterior), e o comando aponta qualquer arquivo alterado, removido ou fora de ordem desde então. Ele mostra uma mudança, não a impede: compare com as cópias no git e na branch de registros |
| O próprio kit mudou | `git checkout <base> -- .patternflow-ai-factory/` o restaura a partir da branch base |
| Tudo | Clone de novo a partir do remoto |
