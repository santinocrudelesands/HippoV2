# Hippo V2

Hippo V2 is a clean-slate, domain-authoritative memory MCP server. It does not import or reuse code from the old Hippo application.

Mem0 owns live personal/profile memory, Graphiti owns live project/relational/temporal memory, and the Wiki owns ingested documents. Secure local Markdown is a durable operation ledger and recovery backup—not a universal live truth store.

## What works

- Secure Markdown operation ledger with pending/completed/failed state and backend references.
- Ledger-first `remember`, with completion determined by the routed domain authority.
- Bounded authority-routed `recall` across Mem0, Graphiti, and Wiki, plus explicit stale ledger fallback.
- Proposal creation plus confirmation-gated approve/reject/archive/supersede/merge review.
- Source-backed Markdown/text ingestion with secret scanning.
- Deterministic Wiki source freshness, lint, catalog, generated index, and maintenance recommendations.
- Separate evidence-backed Wiki-page proposals with confirmation-gated publication and provenance grades.
- Structured Wiki lifecycle auditing plus generated human-readable change history.
- Versioned deterministic Graphiti decay, Wiki freshness/lifecycle ranking, final recall fusion, and fixed tie-breakers. Time changes rank, never deletion.
- LangGraph remember, recall, review, reconciliation, and forgetting workflows, exported for LangSmith Studio.
- Safe archive/hard-delete preview/apply flow.
- Backend reconciliation planning.
- Local health checks and structured audit logging.
- Stdio MCP tools for the workflows above.

## Run

- Node.js 22 (the LangGraph local server configuration targets Node 22).
- `npm install`

Then run:

```bash
npm test
npm run typecheck
npm run build
npm start
```

`npm start` launches the stdio MCP server; `npm run start:cli` launches the normal interactive CLI. After linking/installing, use commands like `hippo health`, `hippo remember ...`, and `hippo recall ...`. For both modes, client setup, Inspector usage, and first tool calls, see `docs/development/cli-quickstart.md`.

For a clean Linux installation with OpenCode as the MCP client, use the prerequisite checker and bounded setup command:

```bash
npm run build
npm run setup:linux -- check
npm run setup:linux -- opencode
```

The setup stores private state under XDG user directories, configures the built Hippo MCP entry without credentials, and starts a loopback-only Graphiti + Neo4j stack. See `docs/operations/linux-opencode-setup.md` for the supported contract, least-privilege Docker guidance, exact files changed, verification, and recovery.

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

A user-level systemd timer is installed by `deploy/systemd/hippo-v2-reconcile.timer` and runs daily around 03:15 with a small randomized delay. Full configuration, installation, safety behavior, and troubleshooting are documented in `docs/operations/reconciliation-job.md`. Inspect it with:

```bash
systemctl --user status hippo-v2-reconcile.timer
journalctl --user -u hippo-v2-reconcile.service
```

Set `HIPPO_MEMORY_HOME` to move the local workspace. It defaults to `.hippo-memory` under the process working directory.

## Configure domain authorities

Hippo V2 automatically reads `HippoV2/.env` when started from `HippoV2/`; process environment variables take precedence. The committed safe reference is `HippoV2/.env.example`.

- Set `HIPPO_MEM0_API_KEY` to make Mem0 Cloud authoritative for personal/profile memory through `HIPPO_MEM0_MCP_URL` (default: `https://mcp.mem0.ai/mcp`).
- Set `HIPPO_GRAPHITI_MCP_URL` to make Graphiti authoritative for project/relational/temporal memory (default local endpoint: `http://localhost:8000/mcp`). V2 owns its Graphiti source under `graphiti/`.
- If a required authority is unset or unavailable, `remember` durably records a failed operation. It does not report the backup ledger as successful live memory.
- Recall queries authorities by domain. Set `include_ledger_fallback: true` only when explicitly accepting possibly stale backup content.
- Set `HIPPO_WIKI_TIME_DECAY_POLICY_PATH` and `HIPPO_RECALL_RANKING_POLICY_PATH` to override the committed, startup-validated policies in `config/`. Graphiti's separate service uses `GRAPHITI_TIME_DECAY_POLICY_PATH`.

Recall accepts `temporal_mode: "current"` (default) or `"historical"`. Current mode applies deterministic applicability, decay, freshness, and lifecycle policy. Historical mode keeps old, invalidated, archived, stale, and superseded information available for audit. Retrieval or use frequency never changes temporal rank. Formulas, provenance, policy values, and score explanations are documented in `docs/concepts/deterministic-temporal-retrieval.md`.

Hippo records returned authority IDs in the ledger so archive, hard-delete, reconciliation, audit, and recovery can target exact Hippo-managed objects. Dynamically discovered external objects are labeled `external_untracked` and are not claimed as lifecycle-managed.

### V2 Graphiti service

HippoV2's Graphiti service is independent of the legacy `hippo/` tree. The Linux setup generates a private environment with a random Neo4j password and persistent XDG data paths. It is configured for the host's Ollama models: `qwen2.5:7b-instruct` for extraction and `nomic-embed-text:latest` for 768-dimensional embeddings. Start the self-contained Neo4j + Graphiti stack through `npm run setup:linux -- opencode`, or manually use the generated environment:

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

A managed LangSmith Deployment is the preferred production runtime, but the durable operation ledger and audit journal must not live only on an ephemeral container filesystem. The near-term storage direction is persistent filesystem/NFS in strict single-writer mode, documented in `docs/operations/persistent-filesystem-storage.md`. Managed deployment requirements remain in `docs/operations/langsmith-deployment.md`.

## Core rule

```text
personal/profile memory -> pending ledger operation -> Mem0 authority -> completed/failed ledger outcome
project/temporal memory -> pending ledger operation -> Graphiti authority -> completed/failed ledger outcome
source material -> Wiki authority -> optional reviewed memory operation
recall -> live authorities first; ledger backup only by explicit request
```

Knowledge is never promoted automatically. Secret-looking content is rejected before ledger or authority writes.
