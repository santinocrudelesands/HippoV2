# Linux setup for OpenCode

This optional setup is for Linux users who want OpenCode and a persistent local Graphiti service. For the local Wiki demo, skip this guide and follow the [README](../../README.md). It configures one Linux user, keeps runtime data outside the checkout, starts a loopback-only Graphiti stack, and registers HippoV2 as a global OpenCode MCP server.

## Contract

Supported runtime:

- Linux;
- Node.js 22 and npm;
- OpenCode;
- Docker Engine with Compose and a reachable daemon;
- Ollama reachable from Docker containers through `host.docker.internal:11434`;
- Ollama models `qwen2.5:7b-instruct` and `nomic-embed-text:latest`.

The setup command never installs system packages, uses `sudo`, enables services, changes Docker permissions, downloads models, or authenticates OpenCode. Those are explicit administrator/user actions.

Docker socket access is effectively administrative access to the host. Do not add a user to the `docker` group merely to make this command pass. Prefer an administrator-managed engine or a correctly configured rootless Docker daemon. Follow the Docker documentation for the installed distribution.

## 1. Install prerequisites

Install Node.js 22, OpenCode, Docker Engine with Compose, and Ollama from their official instructions. Then fetch the two local models:

```bash
ollama pull qwen2.5:7b-instruct
ollama pull nomic-embed-text
```

Ollama's default loopback-only listener is not reachable through Docker's Linux host gateway. Configure Ollama to listen on a host address that the Docker bridge can reach, and use host firewall rules so port 11434 is not exposed to untrusted networks. On systemd installations this is commonly an administrator-managed `OLLAMA_HOST` service setting; the exact safe bind address depends on the host and Docker network. Setup verifies reachability from inside the Graphiti container and fails if this boundary is not working.

Authenticate OpenCode separately with the provider you intend to use:

```bash
opencode auth login
opencode auth list
```

HippoV2 never copies provider credentials into its OpenCode MCP entry.

## 2. Build and inspect readiness

From the HippoV2 checkout:

```bash
npm ci
npm run build
npm run setup:linux -- check
```

`check` is read-only. Every required check must report `PASS`. A Docker CLI version is not enough: `docker info` must also reach the selected daemon.

If Docker is accidentally targeting a missing Docker Desktop socket, inspect `DOCKER_HOST` and the active Docker context yourself. The setup command does not rewrite either one.

## 3. Configure OpenCode and start Graphiti

```bash
npm run setup:linux -- opencode
```

This performs bounded user-level changes:

1. Creates private XDG-scoped Hippo directories.
2. Generates a random Neo4j password in a `0600` environment file.
3. Preserves unrelated OpenCode settings and adds `mcp.hippo`.
4. Starts Neo4j and Graphiti with Docker Compose, waits for health checks, and verifies that Graphiti's container can reach host Ollama.
5. Asks OpenCode to connect to the Hippo MCP server.

Default paths:

```text
OpenCode config:  ${OPENCODE_CONFIG:-${OPENCODE_CONFIG_DIR:-${XDG_CONFIG_HOME:-~/.config}/opencode}/opencode.json}
Graphiti env:     ${XDG_CONFIG_HOME:-~/.config}/hippo-v2/graphiti.env
Hippo ledger:     ${XDG_STATE_HOME:-~/.local/state}/hippo-v2/memory
Neo4j data/logs:  ${XDG_DATA_HOME:-~/.local/share}/hippo-v2/neo4j/
```

Existing `opencode.json` and `opencode.jsonc` files are both accepted, including JSONC comments and trailing commas. Setup preserves unrelated configuration values, although the rewritten file is normalized as JSON. If both filenames exist in the selected directory, setup refuses the ambiguous target. `OPENCODE_CONFIG` and `OPENCODE_CONFIG_DIR` are honored. Relative `XDG_*_HOME` values are ignored in accordance with the XDG specification.

The OpenCode entry executes the built artifact directly:

```text
node /absolute/path/to/HippoV2/dist/index.js mcp
```

Its working directory is the private Hippo state directory, not the checkout. Absolute policy paths are supplied explicitly, so the MCP process does not load a checkout-local `.env`. The entry contains no Mem0, Neo4j, model-provider, or OpenCode credentials. Mem0 therefore remains unconfigured in this first local setup unless the user deliberately supplies it through a separate private process environment.

If an existing `mcp.hippo` entry differs, setup fails instead of replacing it. Review the existing entry, then use this only when replacement is intended:

```bash
npm run setup:linux -- opencode --force
```

`--force` replaces only `mcp.hippo`. It never rotates or overwrites an existing Graphiti environment/password file. On every rerun, setup validates the preserved environment's data paths, fixed port, Ollama endpoints, model names, and 768-dimensional embedding setting before starting services.

To prepare files without requiring or starting Docker/Ollama:

```bash
npm run setup:linux -- opencode --no-start
```

`--no-start` is **not a dry run**. It still writes the OpenCode config, private environment file, and XDG directories. It skips Graphiti startup and live MCP verification. Back up any existing OpenCode config before either setup mode if you need to preserve comments or formatting. A failed startup can leave prepared files or running containers; inspect the paths above and the Compose status below before retrying.

## 4. Verify from OpenCode

```bash
opencode mcp list
```

The `hippo` server should be connected. In OpenCode, call Hippo's `health` tool before writing memory. A complete local setup should report a writable workspace and should not return Graphiti connection failures.

The setup keeps Graphiti on `127.0.0.1:8000`. Neo4j has no host-published port. Both services use the private generated password, and Neo4j data survives container replacement in the XDG data directory.

## Operations

Set the environment-file path once for convenience:

```bash
HIPPO_GRAPHITI_ENV="${XDG_CONFIG_HOME:-$HOME/.config}/hippo-v2/graphiti.env"
```

Start or refresh:

```bash
docker compose --env-file "$HIPPO_GRAPHITI_ENV" -f /absolute/path/to/HippoV2/docker-compose.graphiti.yml up -d --build --wait --wait-timeout 300
```

Inspect:

```bash
docker compose --env-file "$HIPPO_GRAPHITI_ENV" -f /absolute/path/to/HippoV2/docker-compose.graphiti.yml ps
docker compose --env-file "$HIPPO_GRAPHITI_ENV" -f /absolute/path/to/HippoV2/docker-compose.graphiti.yml logs graphiti-mcp
```

Stop without deleting data:

```bash
docker compose --env-file "$HIPPO_GRAPHITI_ENV" -f /absolute/path/to/HippoV2/docker-compose.graphiti.yml down
```

Do not add `--volumes` as a routine cleanup step. The Compose stack uses host directories for persistence, but destructive cleanup should still be deliberate. Neo4j may change ownership of its data and log directories to its container UID; setup deliberately does not retake ownership on reruns. Use Docker-aware, administrator-reviewed backup and restore procedures rather than broadening host permissions.

The generated Neo4j password is private from ordinary local users, but anyone with control of the selected Docker daemon can inspect container environments. Docker access is already an administrative trust boundary.

## Troubleshooting

- `docker info` fails: repair the selected Docker daemon/context; setup will not grant socket access.
- Ollama model check fails: pull the exact missing model and rerun `check`.
- Port 8000 is occupied: stop the conflicting process. This first supported profile intentionally fixes Graphiti to loopback port 8000; setup rejects mismatched preserved environments rather than silently producing an inconsistent OpenCode URL.
- OpenCode reports a different Hippo command: a nearer project `.opencode/opencode.json` may override global configuration.
- Setup refuses a symbolic-link configuration file: replace it with a regular private file or manage the OpenCode entry manually after reviewing the trust boundary.
- Graphiti cannot reach Ollama: verify Ollama is listening on the host and that Docker supports the Linux `host-gateway` mapping.
- Existing Neo4j data rejects authentication: restore the original private `graphiti.env`; do not generate a new password against an existing database directory.
- Existing Graphiti environment is incompatible: restore the generated values or deliberately migrate the data/config; setup will not silently rewrite the preserved password file.
