# Hippo V2

Hippo V2 is a clean-slate, domain-authoritative memory MCP server. It does not import or reuse code from the old Hippo application.

Mem0 owns live personal/profile memory, Graphiti owns live project/relational/temporal memory, and the Wiki owns ingested documents. Secure local Markdown is a durable operation ledger and recovery backup—not a universal live truth store.

## Try the local Wiki first

Use Node.js 22. From the repository root, `cd HippoV2` (the directory containing this README and `package.json`), then run:

```bash
npm ci
npm run build
npm run demo:wiki
```

The demo exercises local document ingestion and retrieval. It needs no API key, `.env`, OpenCode, Docker, Ollama, or running memory service. It does not verify Mem0 or Graphiti.

## Choose how to run Hippo

- **CLI:** Run `npm run start:cli`. For a single command, use `node dist/index.js cli tools`. See the [CLI quickstart](docs/development/cli-quickstart.md).
- **Stdio MCP:** Configure your client to launch `node /absolute/path/to/dist/index.js mcp`. Set a working directory and private workspace as described in the [client setup](docs/development/cli-quickstart.md#7-configure-a-stdio-mcp-client). No global npm link is needed.
- **Linux with OpenCode and local Graphiti:** Follow the [Linux setup guide](docs/operations/linux-opencode-setup.md). This optional installer writes user configuration and starts containers. It is not part of the Wiki demo.
- **Check a live authority:** Follow the [opt-in write and recall walkthrough](docs/development/cli-quickstart.md#verify-a-live-authority-opt-in) against a test backend you control.

### Reviewed reconciliation job

The scheduled reconciliation workflow is exposed in LangGraph Studio as `hippo_reconcile_job` with visible nodes:

```text
preview_reconciliation -> review_reconciliation -> apply_approved_reconciliation -> finalize_reconciliation
```

The reviewer applies deterministic safety guardrails first, then optionally asks a local Ollama model for a second review. Reviewer model settings live in the separate, gitignored `.env.reconcile` file:

```bash
cp .env.reconcile.example .env.reconcile
```

Change `HIPPO_RECONCILE_REVIEW_MODEL` there to try another installed Ollama chat/instruct model. Set `HIPPO_RECONCILE_REVIEW_MODE=deterministic` to disable model calls. The model can only approve repairs that already pass deterministic guardrails; `uncheckable`, `orphan`, unsupported, and destructive suggestions are rejected.

If you install and enable the optional `deploy/systemd/hippo-v2-reconcile.timer` user unit, it runs daily around 03:15 with a small randomized delay. Full configuration, installation, safety behavior, and troubleshooting are documented in `docs/operations/reconciliation-job.md`. Inspect it with:

```bash
systemctl --user status hippo-v2-reconcile.timer
journalctl --user -u hippo-v2-reconcile.service
```

Set `HIPPO_MEMORY_HOME` to move the local workspace. It defaults to `.hippo-memory` under the process working directory.

## Configure domain authorities

Hippo reads `.env` from its process working directory. Process environment variables take precedence. Review `.env.example` before copying settings: a configured authority can receive memory content, and enabled LangSmith tracing can send traces when credentials are present.

- Set `HIPPO_MEM0_API_KEY` to make Mem0 Cloud authoritative for personal/profile memory through `HIPPO_MEM0_MCP_URL` (default: `https://mcp.mem0.ai/mcp`).
- Set `HIPPO_GRAPHITI_MCP_URL` to make Graphiti authoritative for project/relational/temporal memory (default local endpoint: `http://localhost:8000/mcp`). The tracked, independently licensed Graphiti service is under `provider/graphiti/mcp_server/`.
- If a required authority is unset or unavailable, `remember` durably records a failed operation. It does not report the backup ledger as successful live memory.
- Recall queries authorities by domain. Set `include_ledger_fallback: true` only when explicitly accepting possibly stale backup content.
- Set `HIPPO_WIKI_TIME_DECAY_POLICY_PATH` and `HIPPO_RECALL_RANKING_POLICY_PATH` to override the committed, startup-validated policies in `config/`. Graphiti's separate service uses `GRAPHITI_TIME_DECAY_POLICY_PATH`.

Recall accepts `temporal_mode: "current"` (default) or `"historical"`. Current mode applies deterministic applicability, decay, freshness, and lifecycle policy. Historical mode keeps old, invalidated, archived, stale, and superseded information available for audit. Retrieval or use frequency never changes temporal rank. Formulas, provenance, policy values, and score explanations are documented in `docs/concepts/deterministic-temporal-retrieval.md`.

Hippo records returned authority IDs in the ledger so archive, hard-delete, reconciliation, audit, and recovery can target exact Hippo-managed objects. Dynamically discovered external objects are labeled `external_untracked` and are not claimed as lifecycle-managed.

### V2 Graphiti service

HippoV2 uses its own Graphiti service. The Linux setup generates a private environment with a random Neo4j password and persistent XDG data paths. It is configured for the host's Ollama models: `qwen2.5:7b-instruct` for extraction and `nomic-embed-text:latest` for 768-dimensional embeddings. Start the self-contained Neo4j + Graphiti stack through `npm run setup:linux -- opencode`, or manually use the generated environment:

```bash
docker compose --env-file "${XDG_CONFIG_HOME:-$HOME/.config}/hippo-v2/graphiti.env" -f docker-compose.graphiti.yml up -d --build
```

The V2 Compose file publishes Graphiti only on `127.0.0.1:8000`, keeps Neo4j off host ports, and maps `host.docker.internal` to Docker's Linux host gateway so Graphiti can reach host Ollama at port 11434.

## LangSmith Studio

`langgraph.json` exports the production `hippo_remember`, `hippo_recall`, `hippo_review`, `hippo_reconcile`, `hippo_reconcile_job`, and `hippo_forget` compiled graphs from `src/langgraph.ts`. Studio imports the same ledger-first, domain-authoritative runtime used by MCP without starting the stdio server.

```bash
npm install
HIPPO_MEMORY_HOME=.hippo-memory-studio npm run langgraph:dev -- --host 127.0.0.1 --no-browser
```

Open the Studio URL printed by `langgraphjs dev` (normally `https://smith.langchain.com/studio/?baseUrl=http://127.0.0.1:2024`). Select `hippo_remember` or `hippo_recall` to inspect its graph and execution trace.

If Studio is running on a remote server but the browser is on another computer, forward the local API securely from the browser computer:

```bash
ssh -N -L 2024:127.0.0.1:2024 user@your-server
```

Then open the same Studio URL locally. The isolated Studio memory home avoids conflict with HippoV2's single-writer production workspace. For the complete graph list, current and historical recall inputs, using real data, port changes, and troubleshooting, see `docs/development/langgraph-studio.md`.

Use these Studio inputs:

```json
{
  "request": {
    "content": "I prefer concise project updates.",
    "scope": "global",
    "source_refs": ["explicit:user"]
  },
  "normalized": false,
  "evaluation": null,
  "result": null
}
```

```json
{
  "request": {
    "query": "concise project updates",
    "include_knowledge": true,
    "temporal_mode": "current",
    "max_sources": 10,
    "max_knowledge_sources": 3
  },
  "normalized": false,
  "result": null
}
```

The `remember` graph visibly separates normalization, classification/policy, durable pending-ledger write, Mem0 authority completion, and Graphiti authority completion. The `recall` graph routes to live authorities, keeps `search_ledger_backup` disabled unless fallback is requested, and shows Wiki document lookup as its own `search_wiki` node feeding `knowledge_context`. Review, reconciliation, and forgetting mutations are separate confirmation-gated graphs. Do not put secrets in Studio inputs or checked-in configuration.

## Managed deployment

Managed LangSmith Deployment is designed, not supported. The durable operation ledger and audit journal must not live only on an ephemeral container filesystem. The near-term storage direction is persistent filesystem/NFS in strict single-writer mode, documented in `docs/operations/persistent-filesystem-storage.md`. See the [managed deployment gates](docs/operations/langsmith-deployment.md) for single-writer, restart, and restore requirements.

## Core rule

```text
personal/profile memory -> pending ledger operation -> Mem0 authority -> completed/failed ledger outcome
project/temporal memory -> pending ledger operation -> Graphiti authority -> completed/failed ledger outcome
source material -> Wiki authority -> optional reviewed memory operation
recall -> live authorities first; ledger backup only by explicit request
```

Knowledge is never promoted automatically. Secret-looking content is rejected before ledger or authority writes.
