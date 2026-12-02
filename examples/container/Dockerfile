# A disposable environment for an unattended PatternFlow run.
# Build from the repository root, so the image runs this checkout of the kit:
#   docker build -f examples/container/Dockerfile -t patternflow-run .
# Run: see README.md next to this file.
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# The coding CLI that runs the sessions. Claude Code by default; for another CLI,
# install it here and set `provider` in .patternflow-ai-factory/loop/loop.config.json.
ARG CODING_CLI="@anthropic-ai/claude-code"
RUN npm install -g ${CODING_CLI}

# The kit, from this checkout (no dependencies to install at run time).
COPY . /opt/patternflow
RUN cd /opt/patternflow && npm install --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm install -g /opt/patternflow

# An unprivileged user that owns only the work folder.
RUN useradd --create-home --shell /bin/bash runner \
 && mkdir -p /work && chown runner:runner /work
USER runner
WORKDIR /work

CMD ["patternflow", "--help"]
