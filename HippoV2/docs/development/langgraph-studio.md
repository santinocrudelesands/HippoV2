# Viewing HippoV2 in LangGraph Studio

HippoV2 exports its production workflows through `langgraph.json`. LangGraph Studio renders those compiled graphs and shows each node, state transition, input, output, and execution trace.

## Prerequisites

- Node.js 22
- Dependencies installed with `npm install`
- A browser signed into LangSmith
- Run commands from the `HippoV2/` app directory (one level below the Git root)

The visual-only workflow does not require Mem0 or Graphiti to be running. Executing authority-backed nodes does require their corresponding services and environment variables.

**Development dependency warning:** As of this source preview, `@langchain/langgraph-cli@1.9.0` brings in `extract-zip@2.0.1`, for which npm reports unresolved archive-traversal advisories, and `tar@7.5.24`. `npm audit --omit=dev` reports no production advisories, but a full audit still reports four high development-only findings. The published CLI versions do not offer a fix for the `extract-zip` path. Do not run this optional Studio tooling on untrusted projects or archives; reassess upstream fixes before any managed deployment.

## Start the visual server

For visualization and test runs, use an isolated writable workspace so Studio does not contend with the production MCP server or reconciliation job's single-writer lock:

```bash
cd HippoV2 # from the Git repository root
HIPPO_MEMORY_HOME=.hippo-memory-studio npm run langgraph:dev -- --host 127.0.0.1 --no-browser
```

The local API normally listens at `http://127.0.0.1:2024`. Open:

```text
https://smith.langchain.com/studio/?baseUrl=http://127.0.0.1:2024
```

If the browser is on another computer, keep the development server bound to localhost and create an SSH tunnel from the browser computer:

```bash
ssh -N -L 2024:127.0.0.1:2024 user@your-server
```

Then open the same Studio URL in the local browser. Do not expose the development API with `--host 0.0.0.0` unless it is protected by an appropriate network boundary.

Stop the development server with `Ctrl-C`.

## Graphs available in Studio

Select a graph in Studio's graph selector:

- `hippo_remember` — normalize, classify/policy, write pending ledger state, complete Mem0/Graphiti authority writes, finalize.
- `hippo_recall` — plan recall, search ledger/Mem0/Graphiti/Wiki, merge, deterministically rank, apply budgets, finalize.
- `hippo_review` — confirmation-gated proposal review.
- `hippo_reconcile` — preview and apply bounded projection repair.
- `hippo_reconcile_job` — preview, deterministic and optional local-model review, apply approved repairs, finalize.
- `hippo_forget` — preview and confirmation-gated archive or hard delete.

In `hippo_recall`, deterministic Graphiti decay is executed inside `search_graphiti`, Wiki lifecycle/freshness scoring is executed inside `search_wiki`, and configured final fusion is visible at `rank_candidates`. Inspect node outputs to see policy versions and score explanations.

## Current recall example

Select `hippo_recall`, create a run, and use:

```json
{
  "request": {
    "query": "current HippoV2 temporal retrieval policy",
    "scope": "repo",
    "project_id": "hippo-v2",
    "include_knowledge": true,
    "temporal_mode": "current",
    "max_sources": 10,
    "max_knowledge_sources": 3
  },
  "normalized": false,
  "result": null
}
```

Current mode applies applicability and deterministic decay/freshness policies.

## Historical recall example

Use the same graph with:

```json
{
  "request": {
    "query": "previous HippoV2 architecture decisions",
    "scope": "repo",
    "project_id": "hippo-v2",
    "include_knowledge": true,
    "temporal_mode": "historical"
  },
  "normalized": false,
  "result": null
}
```

Historical mode keeps invalidated, archived, stale, and superseded information available for audit without current-state decay exclusion.

## Using real memory data

HippoV2 enforces a single-writer lock. To use the normal `HIPPO_MEMORY_HOME` in Studio, first stop any MCP server, CLI process, reconciliation service, or other Studio process using that workspace. For visual inspection alone, keep using `.hippo-memory-studio`.

## Troubleshooting

### Port 2024 is already in use

Choose another port and adjust the Studio URL or SSH tunnel:

```bash
HIPPO_MEMORY_HOME=.hippo-memory-studio npm run langgraph:dev -- --host 127.0.0.1 --no-browser --port 2025
```

```text
https://smith.langchain.com/studio/?baseUrl=http://127.0.0.1:2025
```

### Writer lock error

Use a separate `HIPPO_MEMORY_HOME`, or stop the process that owns the intended workspace.

### Graph loads but authority nodes fail

Visualization is local, but executing `search_mem0`, `search_graphiti`, or authority-write nodes requires the corresponding MCP service configuration. Check `.env`, start the V2 Graphiti service if needed, and use `hippo health` to inspect authority availability.

### Policy file error at startup

Policy paths are startup-validated. Check:

- `HIPPO_WIKI_TIME_DECAY_POLICY_PATH`
- `HIPPO_RECALL_RANKING_POLICY_PATH`
- `GRAPHITI_TIME_DECAY_POLICY_PATH` for the separate Graphiti MCP service

Relative Hippo policy paths are resolved from the directory where the process starts. Starting from the HippoV2 repository root uses the committed files under `config/`.
