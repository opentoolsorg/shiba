# Pinned to the @cloudflare/sandbox npm version in package.json (0.12.9).
# The "-opencode" variant ships the sandbox container server plus git,
# node, and miscellaneous dev tools. Harness CLIs are pinned on top so the
# exact versions are deterministic regardless of what the base image baked in.
# The @sha256 digest pins the linux/amd64 image manifest verified through
# the Docker Registry v2 API. Later tag changes cannot move it.
FROM docker.io/cloudflare/sandbox:0.12.9-opencode@sha256:7b84b0163bd93f090504daf2f8e33d74a219a90774802f028adbb5b9de8107b5

# Jammy's chromium package is a Snap launcher, not a usable container browser.
# Freeze APT selections in Ubuntu's signed snapshot and verify the official
# Linux amd64 Chrome for Testing build before installing it.
ARG RUN_COMPUTER_APT_SNAPSHOT=20261105T000000Z
ARG RUN_COMPUTER_CHROMIUM_VERSION=158.0.8127.36
ARG RUN_COMPUTER_CHROMIUM_SHA256=dba9cc838e1ce269c33ea68170881127bd15d078fc3ca5891c90802819a4d7c7
RUN set -eux; \
    test "$(dpkg --print-architecture)" = amd64; \
    for suite in jammy jammy-updates jammy-security; do \
      printf 'deb [check-valid-until=no] https://snapshot.ubuntu.com/ubuntu/%s/ %s main universe\n' "$RUN_COMPUTER_APT_SNAPSHOT" "$suite"; \
    done > /tmp/shiba-run-computer.list; \
    apt_snapshot() { apt-get -o Dir::Etc::sourcelist=/tmp/shiba-run-computer.list -o Dir::Etc::sourceparts=- -o Acquire::Retries=3 -o Acquire::https::Timeout=30 "$@"; }; \
    apt_snapshot update; \
    apt_snapshot install -y --no-install-recommends \
      python3 python3-pil unzip xvfb x11-utils openbox xdotool scrot ffmpeg fonts-liberation \
      libasound2 libatk-bridge2.0-0 libcups2 libdbus-1-3 libgbm1 libglib2.0-0 \
      libnss3-tools libpango-1.0-0 libxcomposite1 libxdamage1 libxkbcommon0 libxrandr2; \
    rm -rf /tmp/shiba-run-computer.list /var/lib/apt/lists/*; \
    curl -fsSL --retry 2 --connect-timeout 15 --max-time 180 -o /tmp/shiba-chromium.zip \
      "https://storage.googleapis.com/chrome-for-testing-public/${RUN_COMPUTER_CHROMIUM_VERSION}/linux64/chrome-linux64.zip"; \
    echo "${RUN_COMPUTER_CHROMIUM_SHA256}  /tmp/shiba-chromium.zip" | sha256sum -c -; \
    unzip -q /tmp/shiba-chromium.zip -d /opt; \
    rm /tmp/shiba-chromium.zip; \
    useradd --system --no-create-home shiba-desktop; \
    command -v Xvfb xdpyinfo openbox xdotool scrot ffmpeg; \
    /opt/chrome-linux64/chrome --version
COPY --from=docker.io/cloudflare/sandbox:1.0.1 /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim

# Workspace analysis tools live in a dedicated Python environment. Agent Reach
# source is pinned and verified. Installing its optional integrations is separate.
ARG AGENT_REACH_COMMIT=7a38047acf26a729cbb27851e3cb81639da86b29
ARG AGENT_REACH_SHA256=4571f8b312f8dbd22c148a3dd40ddf5694be3edb1f2a3dcb39cd6453823e7d04
RUN apt-get update \
  && apt-get install -y --no-install-recommends curl python3 python3-venv \
  && rm -rf /var/lib/apt/lists/* \
  && python3 -m venv /opt/shiba-tools \
  && curl -sSfL -o /tmp/agent-reach.zip "https://codeload.github.com/Panniantong/Agent-Reach/zip/${AGENT_REACH_COMMIT}" \
  && echo "${AGENT_REACH_SHA256}  /tmp/agent-reach.zip" | sha256sum -c - \
  && /opt/shiba-tools/bin/pip install --no-cache-dir duckdb-cli==1.5.6 /tmp/agent-reach.zip \
  && rm /tmp/agent-reach.zip \
  && /opt/shiba-tools/bin/duckdb -version \
  && /opt/shiba-tools/bin/agent-reach help >/dev/null \
  && command -v curl python3 node
ENV PATH="/opt/shiba-tools/bin:${PATH}"

# One image carries every harness (opencode, Claude Code, Codex, Grok, Pi);
# a run picks one at exec time. The credential invariant is unchanged: each
# gets the dummy key, and the real credential is swapped in at the Worker's
# egress boundary. Bumping any of these versions requires re-running the T10
# live acceptance checklist — the harness event parsers couple to the formats.
# The ACP lanes (PLAN-V2-NEXT): the registry's adapters, all Apache-2.0 —
# claude-agent-acp/codex-acp are their own entrypoints; gemini-cli ships
# `--acp` natively; opencode ≥1.18.34 ships the `acp` subcommand.
# `command -v` probes below fail the build if
# an adapter renames its bin.
RUN npm i -g opencode-ai@1.18.34 @anthropic-ai/claude-code@2.1.284 @openai/codex@0.157.1 @xai-official/grok@1.0.41 \
    @earendil-works/pi-coding-agent@1.3.0 @agentclientprotocol/claude-agent-acp@0.86.0 @agentclientprotocol/codex-acp@2.1.1 @google/gemini-cli@0.62.0 \
  && opencode --version && claude --version && codex --version && grok --version && pi --version && gemini --version \
  && command -v claude-agent-acp codex-acp && opencode acp --help >/dev/null \
  && gemini --help 2>&1 | grep -q -- '--acp'

# Cursor Agent CLI — checksum-verified, version-pinned like the other CLIs.
# The tarball ships dist-package/ (the cursor-agent binary plus its native
# .node deps); the binary needs its siblings, so the whole package lands in
# /opt and only a symlink reaches PATH. Version format is Cursor's own
# date-hash release id, mirrored by harness/catalog.ts. Bump requires the
# same T10 pass.
ARG CURSOR_CLI_VERSION=2026.10.01-e373342
RUN set -eux; \
  case "$(uname -m)" in \
    x86_64) a=x64; s=a79726c6e644520e993970be4c45775a6889802b67abe461a677a53219ae28e8;; \
    aarch64) a=arm64; s=785c5f6bf2a60eb1121e27ed8c14f5ee07ed1b5b6692324f2d9a997238245eb5;; \
    *) exit 1;; \
  esac; \
  curl -sSfL -o /tmp/cursor-agent.tar.gz "https://downloads.cursor.com/lab/${CURSOR_CLI_VERSION}/linux/${a}/agent-cli-package.tar.gz"; \
  echo "${s}  /tmp/cursor-agent.tar.gz" | sha256sum -c -; \
  mkdir -p /opt/cursor-agent; \
  tar -xzf /tmp/cursor-agent.tar.gz -C /opt/cursor-agent; \
  rm /tmp/cursor-agent.tar.gz; \
  chmod +x /opt/cursor-agent/dist-package/cursor-agent; \
  ln -sfn /opt/cursor-agent/dist-package/cursor-agent /usr/local/bin/cursor-agent; \
  /usr/local/bin/cursor-agent --version

# Antigravity ACP binary — version-pinned like the other harnesses (T50).
# Google's release archive ships `agy_acp_server.par` + its
# `localharness_external` helper; both must sit in the same directory.
# Google publishes no checksums for these archives (t3code verifies the
# byte count only), so the sha256s below were computed by downloading the
# 1.1.1 x86_64 (681,969,407 B) and arm64 (656,572,786 B) zips from
# dl.google.com on 2026-10-06 and are pinned here — the same model as the
# Devin/Cursor blocks. Recompute both on version bump.
ARG AGY_ACP_VERSION=1.1.1
RUN set -eux; \
  command -v unzip >/dev/null || (apt-get update && apt-get install -y unzip && rm -rf /var/lib/apt/lists/*); \
  case "$(uname -m)" in \
    x86_64) a=x86_64; s=38f62d01b32deb0907b3d39a71ec301fd36369f6ffd1cf262d4af385177f79df;; \
    aarch64) a=arm64; s=ed69e64b308fcb123ab54bf3277bf9cb0d651064f885ea5aab0ff520c7175398;; \
    *) exit 1;; esac; \
  curl -sSfL -o /tmp/agy.zip "https://dl.google.com/agy-extensions/releases/linux/agy-acp-server-agy_acp_server_${AGY_ACP_VERSION}-linux-${a}.zip"; \
  echo "${s}  /tmp/agy.zip" | sha256sum -c -; \
  unzip -o /tmp/agy.zip -d /opt/agy; \
  rm /tmp/agy.zip; \
  chmod +x /opt/agy/agy_acp_server.par /opt/agy/localharness_external; \
  ln -sfn /opt/agy/agy_acp_server.par /usr/local/bin/agy

# ACP registry lane (PLAN-V2-NEXT): a generic installer for
# binary-distributed agents — the resolver emits
# `/opt/acp-agents/<id>/` paths; this script fetches + sha256-verifies +
# unpacks an archive there so a registry binary agent needs no
# per-agent Dockerfile block.
COPY scripts/acp-install.sh /usr/local/bin/shiba-acp-install
RUN chmod +x /usr/local/bin/shiba-acp-install

# Procoder commit gate — checksum-verified, version-pinned like the harnesses.
# Available to every sandboxed agent so quality-gate runs can execute
# `procoder check` inside the container. Bump requires the same T10 pass.
# Bound transient release-download retries; checksum verification stays mandatory.
ARG PROCODER_VERSION=3.6.0
RUN set -eux; \
  case "$(uname -m)" in x86_64) p=linux-amd64;; aarch64) p=linux-arm64;; *) exit 1;; esac; \
  curl --retry 2 --retry-delay 2 --retry-max-time 60 --connect-timeout 10 --max-time 30 -sSfL -o /usr/local/bin/procoder "https://github.com/azrtydxb/procoder/releases/download/v${PROCODER_VERSION}/procoder-${p}"; \
  curl --retry 2 --retry-delay 2 --retry-max-time 60 --connect-timeout 10 --max-time 30 -sSfL -o /tmp/SHA256SUMS "https://github.com/azrtydxb/procoder/releases/download/v${PROCODER_VERSION}/SHA256SUMS"; \
  grep " procoder-${p}\$" /tmp/SHA256SUMS | sed "s/procoder-${p}/procoder/" > /tmp/procoder.sum; \
  cd /usr/local/bin && sha256sum -c /tmp/procoder.sum; \
  chmod +x /usr/local/bin/procoder && procoder version

COPY --chmod=0555 scripts/run-computer.py /usr/local/bin/shiba-run-computer
COPY --chmod=0444 scripts/run-computer.policy.json /etc/opt/chrome_for_testing/policies/managed/shiba.json

EXPOSE 4096
