# server

The web dashboard and its HTTP API. No dependencies.

| File | What it is |
|---|---|
| `server.mjs` | HTTP server: the routes that change something, the live event stream, token check |
| `registry.mjs` | The projects the server serves (`~/.patternflow/projects.json`) |
| `docs.mjs` | The kit documents the Docs page and each page's `?` show: catalogue by topic, help per page, served from the installed package |
| `read-api.mjs` | What every GET route answers, as one function: used by the server and by the snapshot |
| `snapshot.mjs` | The dashboard as one self-contained page with those answers embedded (`serve --snapshot`), for a cloud session; it only shows |
| `history.mjs` | Run history from the working tree and from the repository's git refs |
| `public/index.html` | The dashboard, one file, no build step |

It reads what the driver writes (event stream, run ledgers, journals, state,
gates) through `../bin/ops.mjs`, and acts only through the channels the CLI
uses: control files, the gate-answer tool and a detached driver process.

```bash
node bin/patternflow.mjs serve --port 4321
```

The API is described in [../docs/web-api.md](../docs/web-api.md).
