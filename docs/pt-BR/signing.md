# Assinatura de commits

[English](../signing.md) | **Português (Brasil)**

Quem é autor e quem assina cada commit que o loop faz, e quais linhas a
mensagem recebe. Desligado por default; ligue com `signing.enabled` no
`loop.config.json`. Cada projeto define a própria política; quando ligada, o
loop não começa enquanto faltar uma chave ou uma identidade de que a política
precisa.

## Três tipos de commit

| Tipo | O quê |
|---|---|
| `task` | O trabalho que você pediu: uma feature nova, uma melhoria, um chore, um fix, a volta a uma versão anterior |
| `spec` | Um spec escrito a partir de um cenário que você pediu à session para analisar, antes de entrar no TODO |
| `kit` | Docs, registros, estado do loop: registros de runs, a rotação do DONE, estado de run não commitado |

## A política: você define

Para cada tipo, `signing.kinds.<tipo>` diz:

| Chave | Valores |
|---|---|
| `author` | `owner` (você) ou `provider` (a identidade do agente de codificação) |
| `sign` | `owner`, `provider`, `owner+provider-tag` (você assina o commit; o provider assina uma tag `cosign/<sha>` nele, já que um commit guarda uma assinatura) ou `none` |
| `lines` | Linhas acrescentadas ao fim da mensagem; `{provider}` vira `Nome <email>` |

Um tipo que você deixa de fora mantém o padrão abaixo; uma chave que você deixa
de fora de um tipo mantém o padrão dela.

### A política padrão

```json
"signing": {
  "enabled": true,
  "provider": { "name": "Claude", "email": "noreply@anthropic.com" },
  "kinds": {
    "task": { "author": "owner", "sign": "owner", "lines": ["Generated with Claude Code"] },
    "spec": { "author": "owner", "sign": "owner+provider-tag", "lines": ["Co-authored-by: {provider}"] },
    "kit": { "author": "provider", "sign": "provider", "lines": [] }
  }
}
```

| Tipo | Autor | Assinado por | Mensagem |
|---|---|---|---|
| `task` | Você | Sua chave, nunca a do provider | Termina com `Generated with Claude Code` |
| `spec` | Você | Sua chave, mais a tag do provider no mesmo commit | `Co-authored-by: Claude <noreply@anthropic.com>` |
| `kit` | O provider | A chave do provider | Nenhuma linha extra |

### Outras escolhas

- `Co-authored-by` em toda task, assinada por você:
  `"task": { "lines": ["Co-authored-by: {provider}"] }`.
- Tasks com você como autor, mas assinadas pela chave do provider:
  `"task": { "sign": "provider" }`.
- Nenhuma assinatura, só as linhas da mensagem conferidas: `"sign": "none"` em
  cada tipo. Aí nenhuma chave é necessária.
- Registros como commits seus: `"kit": { "author": "owner", "sign": "owner" }`.

O `patternflow signing` imprime a política em vigor, tipo por tipo.

## De onde vêm as chaves

| | Identidade | Chave |
|---|---|---|
| Você (owner) | `OWNER_GIT_NAME`, `OWNER_GIT_EMAIL`; senão `git config user.name`, `user.email` | `GIT_SIGNING_KEY` (a chave secreta armored, ou o base64 dela, importada no início); senão `git config user.signingkey` na sua máquina |
| Provider | `signing.provider`; padrão `Claude <noreply@anthropic.com>` | Primeiro a assinatura do próprio git do ambiente, quando a identidade do git é o e-mail do provider (uma session do Claude Code na nuvem tem isso); senão `PROVIDER_SIGNING_KEY`; senão a chave secreta do keyring cujo user id tem o e-mail do provider |

Só as chaves que a sua política usa são exigidas. As chaves não podem ter
passphrase: o loop assina sem ninguém olhando. A sua chave: em um ambiente na
nuvem, defina `GIT_SIGNING_KEY` e `OWNER_GIT_*` como secrets; na sua máquina, a
sua configuração do git basta.

**O provider em uma session na nuvem não precisa de nada.** Uma session do
Claude Code na nuvem já configura o git como `Claude <noreply@anthropic.com>` e
assina os commits por conta própria (assinatura SSH pelo programa do
ambiente), e o GitHub mostra esses commits como Verified. O kit encontra essa
configuração e a usa nos commits e tags do provider, sem mexer na chave nem no
programa dela. Os seus commits continuam usando a sua chave: o git da session
é configurado com ela nesses tipos.

**Em outros lugares** (a sua máquina, um container seu), crie uma chave do
provider uma vez:

```bash
patternflow signing provider-key
```

Ele imprime o valor para `PROVIDER_SIGNING_KEY` e a chave pública. O GitHub só
mostra um commit como Verified quando o e-mail da chave é verificado em uma
conta do GitHub; `noreply@anthropic.com` não é, então commits assinados por uma
chave assim aparecem como Unverified. Os seus commits ficam Verified quando a
sua chave está na sua conta do GitHub e `OWNER_GIT_EMAIL` é um e-mail
verificado dela.

```bash
patternflow signing
```

mostra a política, quais chaves foram encontradas e o que falta. O
`patternflow doctor` confere o mesmo.

## Como o loop aplica

- **Sessions de task** rodam com o git configurado, pelo ambiente, para o tipo
  `task`: o autor desse tipo e a chave de assinatura dele (a menos que o tipo
  não assine nada). Um `git commit` simples em uma session segue a política. O
  prompt pede as linhas de mensagem do tipo.
- **O guard de Bash** nega `--no-gpg-sign`, `commit.gpgsign=false` e alterar
  `user.name`, `user.email`, `user.signingkey` ou `commit.gpgsign`.
- **No fechamento**, o driver confere cada commit da branch da task contra a
  política `task`: a chave esperada (a menos que não assine) e cada linha. Um
  commit que falha estaciona a task, com cada commit e o problema dele, e nada
  é publicado.
- **Os commits do próprio driver** (a rotação do DONE, a branch de registros)
  seguem a política `kit`.

## Fora do loop

```bash
patternflow commit --kind task -- -m "feat: booking calendar"
```

```bash
patternflow commit --kind spec -- -m "docs: spec of the waiting list"
```

```bash
patternflow commit --kind kit -- -m "docs: README"
```

Cada um usa o autor e a chave do tipo, acrescenta as linhas dele e cria a tag
do provider quando o tipo é `owner+provider-tag`. Os argumentos depois de `--`
vão para o `git commit`.
