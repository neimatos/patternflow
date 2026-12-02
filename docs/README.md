# Documentation

**English** | [Português (Brasil)](pt-BR/README.md)

| Document | Read it for |
|---|---|
| [architecture.md](architecture.md) | How the parts fit, the loop step by step, where files are written, extension points |
| [configuration.md](configuration.md) | Both config files key by key, and the environment variables |
| [providers.md](providers.md) | Running the sessions with Claude Code or another coding CLI; model tiers |
| [security.md](security.md) | Threat model, isolation, credentials, what the guards cover, restore and reset |
| [stability.md](stability.md) | What is stable, versioning, config migrations, concurrency and locking, what is kept |
| [signing.md](signing.md) | Commit signing: task work by you, specs co-signed, kit commits by the provider; keys and identities |
| [ci.md](ci.md) | CI tiers: the Sr. PE plans how deep a pull request is tested, the diff can raise it, full suites only on promotion |
| [unattended.md](unattended.md) | What runs without you, how `novel` work earns autonomy (100 labelled gate cases by default, Sr. PE and Jev), milestones, evidence from real runs |
| [running.md](running.md) | Local, plugin and cloud use; safety; tests |
| [web-api.md](web-api.md) | The dashboard's HTTP API |
| [prompts.md](prompts.md) | What the driver tells each session, how the Sr. PE, the pipeline session and the agents hand work over, and the writing rules (lean output, silent mode, closed context) |
| [languages.md](languages.md) | Why the agents read English, the token cost of other languages, and the translation module |
| [faq.md](faq.md) | Short answers to common questions |
| [troubleshooting.md](troubleshooting.md) | Messages and symptoms, their cause and what to do |
| [releasing.md](releasing.md) | How a version is released |

Per-folder guides: [engine](../engine/README.md), [bin](../bin/README.md),
[server](../server/README.md), [skills](../skills/README.md),
[cloud-skills](../cloud-skills/README.md),
[template](../template/README.md).

The protocols a project runs under are in
[`template/docs/50-standards`](../template/docs/50-standards): lanes, the
unattended protocol, the event schema and the control protocol.
