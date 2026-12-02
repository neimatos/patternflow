# Como fazer uma release

[English](../releasing.md) | **Português (Brasil)**

Para mantenedores. As versões seguem [stability.md](stability.md).

## Branches

| Branch | Guarda | Quem escreve nela |
|---|---|---|
| `main` | A próxima release; cada release é um commit com tag nela | Só pull requests |
| `release/vX.Y.Z` | Uma release em preparação | Mantenedores: versão, changelog, últimas correções |
| feature branches | Uma mudança | Qualquer pessoa, depois um pull request para `main` |

## Proteção de branches

`main` só aceita mudanças por pull requests cujas verificações do CI
passaram. Nas configurações do repositório, em Branches, crie uma regra para
ela com estas verificações obrigatórias:
`lint`, `test (node 20, ubuntu-latest)`, `test (node 22, ubuntu-latest)`,
`test (node 24, ubuntu-latest)`, `test (node 22, macos-latest)`, `coverage`,
`package`; e sem force push nem exclusão. Um job do CI renomeado precisa ser
renomeado na regra também, senão todo pull request espera uma verificação que
nunca roda.

## Passos

1. **Escolha a versão.** Um patch só para correções; uma versão minor para
   features, ou para qualquer mudança listada em **Breaking**.
2. **Crie a release branch** a partir de `main`: `release/vX.Y.Z`.
3. **Changelog.** Renomeie **Unreleased** em `CHANGELOG.md` para a versão e a
   data. Cada mudança breaking tem os seus passos de migração, e
   [stability.md](stability.md) tem a tabela de migração dela.
4. **Números de versão.** Defina a versão em `package.json`,
   `.claude-plugin/plugin.json` (e em `.claude-plugin/marketplace.json`, se ele
   tiver uma), e no badge de versão dos dois READMEs. Uma mudança de formato de
   config também aumenta `SCHEMA_VERSION` em `engine/lib/project.mjs` e
   `schemaVersion` nos templates.
5. **Verificações.** Em um clone limpo da release branch:

   ```bash
   npm ci && npm run lint && npm test && npm run check
   ```

   ```bash
   npm pack --dry-run
   ```

   O job `package` do CI instala o tarball e o executa; ele precisa estar verde.

   Depois, um run real com o Claude Code atual, em um projeto descartável (os
   testes usam só um binário substituto):

   ```bash
   patternflow run --smoke
   ```

   E o plugin, instalado pelo Claude Code real a partir do checkout numa pasta
   home descartável:

   ```bash
   npm run smoke:plugin
   ```
6. **Merge em `main`** com um pull request da release branch; depois crie a tag
   `vX.Y.Z` no commit de merge e publique uma release no GitHub com a seção do
   changelog como notas.
7. **Abra o próximo ciclo.** Adicione uma seção **Unreleased** vazia ao
   changelog em `main`.
8. **Publique** o `@patternflow/cli`: `npm publish` a partir da tag (público
   pelo `publishConfig`), por um membro da organização `patternflow` no npm.
   Depois que o pacote existir, o trusted publishing do npm pode deixar um
   workflow de release publicá-lo sem um token guardado.

Uma correção que não pode esperar a próxima release: crie `hotfix/vX.Y.Z` a
partir de `main` e siga os mesmos passos de 3 a 8.

Uma correção de segurança segue o [SECURITY.md](../../SECURITY.md): corrija em
privado, faça a release e depois publique o advisory.
