# Níveis de CI

[English](../ci.md) | **Português (Brasil)**

Quanto um pull request aberto pelo loop é testado no CI. O Sr. PE decide ao
planejar a task; o diff pode subir o nível, nunca baixar. Uma feature ainda não
concluída não roda CI; uma concluída é testada de novo só na profundidade da
mudança; as suítes completas rodam quando o trabalho é promovido para a branch
de deploy.

## Os níveis

| Nível | Quando | O que o CI roda |
|---|---|---|
| `0` | A feature ainda não está concluída | Nada. As verificações da própria task no loop (typecheck, build, testes com escopo, uma probe e2e) bastam |
| `1` | Uma feature concluída, mudança rasa, sem efeito em outros models ou regras de negócio: uma coluna opcional ou com default e sem relação, um texto, um componente isolado | Por workspace tocado: setup, check e só os testes relacionados aos arquivos alterados |
| `2` | Uma feature concluída, mudança em lógica ou regra de negócio, ou em código crítico | A suíte completa dos workspaces tocados e dos workspaces que os usam |
| `3` | Uma promoção para a branch de deploy (por exemplo `develop` para `staging`) | Todos os workspaces, completo |

Uma feature está concluída quando o fechamento do módulo rodou
(`docs/20-tasks/closure/<módulo>.md`) ou o owner a declarou concluída. Remover
ou mudar o tipo de uma coluna, uma nova constraint ou relação, e qualquer coisa
em auth, permissões, isolamento de tenant, pagamentos ou credenciais é nível 2,
não 1.

## Quem decide o quê

1. **O Sr. PE planeja o nível.** O `LOOP-PLAN` dele traz
   `"ci": { "tier": 1, "workspaces": ["backend"], "reason": "..." }`
   ([prompts.md](prompts.md)). O driver o registra no journal
   (`[ci] T-ID: tier ...`) e no evento `task.started`. Um plano sem um bloco
   `ci` válido recebe o `ci.defaultTier`, com o motivo.
2. **O publicador põe as labels no pull request.** O driver passa a decisão ao
   script publicador (`FACTORY_PUBLISH_TASK`) como variáveis de ambiente:
   `FACTORY_CI_TIER`, `FACTORY_CI_WORKSPACES`, `FACTORY_CI_REASON` e
   `FACTORY_CI_LABELS` (`ci:1,ci-ws:backend`). Ele adiciona as labels ao abrir
   o pull request, com o próprio token: labels adicionadas pelo token
   embutido de um workflow não disparam outros workflows.
3. **O CI roda `patternflow ci`.** Ele lê as labels, compara o plano com o
   diff contra a base e sobe o nível onde o diff foi além:
   - um arquivo alterado casa com `ci.critical`: no mínimo `ci.criticalTier` (2);
   - um arquivo alterado pertence a um workspace que o plano não citou: esse
     workspace entra, e o nível 0 vira 1;
   - nenhuma label (um pull request aberto à mão): `ci.defaultTier`;
   - `--promotion`: nível 3.

   Depois roda os comandos do nível final e escreve um relatório: planejado,
   final, cada motivo da subida, o resultado e os segundos de cada comando. No
   GitHub Actions o relatório vai para o resumo do run; `--json <file>` o
   guarda como artifact. Quantas vezes o plano bateu com o diff, e quanto cada
   nível custou em minutos, é o benchmark.

## Configuração

`factory.config.json`:

```json
"ci": {
  "defaultTier": 2,
  "criticalTier": 2,
  "critical": [
    "backend/prisma/**",
    "backend/libs/security/**",
    "backend/apps/api/src/auth/**",
    "frontend/packages/shared-auth/**",
    "package-lock.json"
  ],
  "workspaces": {
    "backend": {
      "paths": ["backend/**"],
      "root": "backend",
      "setup": "cd backend && npm ci",
      "check": "cd backend && npm run build",
      "related": "cd backend && npx jest --findRelatedTests {files} --passWithNoTests",
      "full": "cd backend && npx jest"
    },
    "shared-api": {
      "paths": ["frontend/packages/shared-api/**"],
      "root": "frontend",
      "setup": "cd frontend && npm ci",
      "full": "cd frontend && npx turbo run test --filter=@app/shared-api"
    },
    "tenant": {
      "paths": ["frontend/apps/tenant/**"],
      "root": "frontend",
      "uses": ["shared-api"],
      "setup": "cd frontend && npm ci",
      "check": "cd frontend && npx turbo run typecheck --filter=@app/tenant",
      "related": "cd frontend && npx vitest related --run {files}",
      "full": "cd frontend && npx turbo run test --filter=@app/tenant"
    }
  }
}
```

| Chave | Significado |
|---|---|
| `critical` | Padrões de caminho (`**` quaisquer pastas, `*` dentro de uma) de código cuja mudança nunca é rasa |
| `workspaces.<nome>.paths` | Os arquivos que o workspace possui |
| `workspaces.<nome>.root` | Pasta à qual `{files}` é relativo |
| `workspaces.<nome>.uses` | Workspaces de que ele depende: uma mudança de nível 2 em um deles também roda este |
| `setup`, `check`, `related`, `full` | Comandos, rodados a partir da raiz do repositório. `related` recebe `{files}`: os arquivos alterados daquele workspace, entre aspas |
| `defaultTier`, `criticalTier` | Veja acima |

O `patternflow doctor` confere a seção (nomes de workspace, `uses`).

## O workflow

Copie [`template/github/patternflow-ci.yml`](../../template/github/patternflow-ci.yml)
para `.github/workflows/` e defina `DEPLOY` (a branch para onde vai uma
promoção) e `KIT` (a CLI vendorizada, ou `patternflow`). Ele roda em pull
requests para a branch base e a de deploy, roda de novo quando uma label muda,
cancela um run que ficou velho por um novo push e guarda o relatório como
artifact.

Localmente, `patternflow ci --base origin/develop --labels ci:1,ci-ws:backend
--dry-run` mostra a decisão e os comandos sem rodá-los.

## O que o CI nunca faz

- Rodar as suítes completas em todo pull request para a branch base: só o
  nível 2 no que a mudança alcança, e o nível 3 na promoção.
- Baixar o nível do Sr. PE.
- Substituir as verificações do próprio loop: a probe e2e de cada task
  continua rodando no loop, contra a stack que o ambiente sobe.
