# Running PatternFlow in a container

A throwaway environment for an unattended run: the project is cloned inside,
the container holds no other files of yours, and it is deleted after. Two
ways: a single container, or the same container with its network closed
except for a few hosts.

The image runs the kit from this checkout. Build it from the repository root:

```bash
docker build -f examples/container/Dockerfile -t patternflow-run .
```

## One container

```bash
docker run --rm -it \
  --env ANTHROPIC_API_KEY \
  --memory 4g --cpus 2 --pids-limit 512 \
  --cap-drop ALL --security-opt no-new-privileges \
  patternflow-run bash -c '
    git clone https://github.com/<owner>/<repo>.git /work/repo &&
    cd /work/repo &&
    patternflow doctor &&
    patternflow run --once'
```

- Pass only the variables the run needs (`--env NAME` without a value takes it
  from your shell, so it is not written in the command).
- `--memory`, `--cpus` and `--pids-limit` cap what a session can use;
  `--cap-drop ALL` and `no-new-privileges` remove what it does not need.
- The network is open. For a closed one, use the next section.

## Closed network

[`compose.yaml`](compose.yaml) puts the run container on a private Docker
network with no route out. Its only way out is the `egress` proxy
([`egress/proxy.mjs`](egress/proxy.mjs), plain Node), which lets HTTPS and HTTP
through only to the hosts in [`egress/allowed-hosts.txt`](egress/allowed-hosts.txt)
and answers 403 to anything else:

```
github.com, codeload.github.com, objects.githubusercontent.com   git remote
registry.npmjs.org                                                npm
api.anthropic.com                                                 model API
```

Add your own git host, package registry or model provider there
(`*.example.com` covers subdomains), then:

```bash
docker compose -f examples/container/compose.yaml build
```

```bash
docker compose -f examples/container/compose.yaml run --rm run bash
```

Inside, check the network before the run:

```bash
node /usr/local/bin/check-egress.mjs
```

It checks that an allowed host passes the proxy, that `example.com` and
`pypi.org` get 403, and that nothing leaves without the proxy. Then clone and
run as above. The proxy logs every host it allows or denies:

```bash
docker compose -f examples/container/compose.yaml logs egress
```

`ANTHROPIC_API_KEY` is taken from your shell when set. The proxy sees host
names only, never the content: HTTPS stays end to end.

## Records and pushing

Push from outside after review. To keep run records, set
`records.publish: "push"` and give the container a token that can push only
the `patternflow-records` branch, or use `"commit"` and copy them out.

## Another coding CLI

Build with `--build-arg CODING_CLI=<npm package>`, add its API host to
`egress/allowed-hosts.txt`, and set `provider` in the project's
`loop.config.json` ([docs/providers.md](../../docs/providers.md)).
