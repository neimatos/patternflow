# Documentação

[English](../README.md) | **Português (Brasil)**

| Documento | Leia para entender |
|---|---|
| [architecture.md](architecture.md) | Como as partes se encaixam, o loop passo a passo, onde os arquivos são gravados, pontos de extensão |
| [configuration.md](configuration.md) | Os dois arquivos de configuração chave por chave, e as variáveis de ambiente |
| [providers.md](providers.md) | Rodar as sessions com o Claude Code ou outra CLI de código; tiers de modelo |
| [security.md](security.md) | Threat model, isolamento, credenciais, o que os guards cobrem, restaurar e reiniciar |
| [stability.md](stability.md) | O que é estável, versionamento, migrações de config, concorrência e lock, o que é mantido |
| [signing.md](signing.md) | Assinatura de commits: o trabalho das tasks por você, specs co-assinados, commits do kit pelo provider; chaves e identidades |
| [ci.md](ci.md) | Níveis de CI: o Sr. PE planeja quanto um pull request é testado, o diff pode subir, suítes completas só na promoção |
| [unattended.md](unattended.md) | O que roda sem você, como o trabalho `novel` ganha autonomia (100 casos rotulados no gate por default, Sr. PE e Jev), milestones, evidências de runs reais |
| [running.md](running.md) | Uso local, como plugin e na nuvem; segurança; testes |
| [web-api.md](web-api.md) | A API HTTP do dashboard |
| [prompts.md](prompts.md) | O que o driver diz a cada session, como o Sr. PE, a session do pipeline e os agentes passam o trabalho, e as regras de escrita (saída enxuta, modo silencioso, contexto fechado) |
| [languages.md](languages.md) | Por que os agentes leem inglês, o custo em tokens de outros idiomas e o módulo de tradução |
| [faq.md](faq.md) | Respostas curtas para perguntas comuns |
| [troubleshooting.md](troubleshooting.md) | Mensagens e sintomas, sua causa e o que fazer |
| [releasing.md](releasing.md) | Como uma versão é lançada |

Guias por pasta: [engine](../../engine/README.md), [bin](../../bin/README.md),
[server](../../server/README.md), [skills](../../skills/README.md),
[cloud-skills](../../cloud-skills/README.md),
[template](../../template/README.md).

Os protocolos sob os quais um projeto roda estão em
[`template/docs/50-standards`](../../template/docs/50-standards): lanes, o
protocolo não assistido, o schema de eventos e o protocolo de controle.
