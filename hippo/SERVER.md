# hippo

Local Streamable HTTP MCP server that exposes seven tools:

- `remember` — classify a memory, then write it to Graphiti and/or Mem0 through downstream MCP HTTP endpoints.
- `recall` — search Graphiti and Mem0 in parallel while an LLM classifies which already-started backend results to include, then interleave and deduplicate included results.
- `classify_memory` — call a dedicated OpenAI-compatible classifier API and apply deterministic route policy.
- `dream_review` — review memory cleanup candidates and save a pending maintenance plan without mutating backends.
- `dream_apply` — apply selected actions from a saved dream review after explicit confirmation.
- `amnesia` — preview and explicitly apply topic-based deletion for exact Mem0/Graphiti IDs.
- `health` — report configured dependencies and endpoint reachability.

`amnesia` is a preview/apply deletion workflow. Preview searches both backends and returns exact candidate objects; apply requires `confirm: true` and those selected candidate objects. Do not call downstream Mem0 or Graphiti deletion tools directly for ordinary topic forgetting.

## Run

```bash
pnpm install
pnpm run build
pnpm start
```

Default server URL: `http://localhost:8766/mcp`.

## Environment

Native Hippo loads `.env` through `dotenv/config` when started from this
directory. `.env.compose.example` is for the optional Docker Compose stack,
not for native `npm start`/`pnpm start` here.

Required for real routing and recall:

- `GRAPHITI_MCP_URL` (default `http://localhost:8000/mcp`)
- `MEM0_MCP_URL` (default `https://mcp.mem0.ai/mcp`)
- `MEM0_API_KEY`
- `MEMORY_ROUTER_LLM_BASE_URL`, `MEMORY_ROUTER_LLM_API_KEY`, and `MEMORY_ROUTER_LLM_MODEL` as fallback LLM settings

Optional:

- `HIPPO_PORT` (default `8766`)
- `MEMORY_ROUTER_PORT` (fallback default `8766`)
- `HIPPO_LLM_TIMEOUT_MS` or `MEMORY_ROUTER_LLM_TIMEOUT_MS` (default `15000`)
- `HIPPO_RECALL_INTENT_MODE` (`letter` or `json`, default `letter`)
- `HIPPO_RECALL_LLM_BASE_URL`, `HIPPO_RECALL_LLM_API_KEY`, and `HIPPO_RECALL_LLM_MODEL` for the fast recall-intent model
- `HIPPO_MEMORY_LLM_BASE_URL`, `HIPPO_MEMORY_LLM_API_KEY`, and `HIPPO_MEMORY_LLM_MODEL` for the more reliable `classify_memory` and `remember` model

Recall starts Mem0 search, Graphiti search, and LLM recall-intent classification at the same time. The LLM does not decide which searches run; it only decides which already-fetched backend results should be included in the final memory brief. In `letter` mode, recall asks the LLM to return one character: `m` for Mem0, `g` for Graphiti, `b` for both, or `n` for no useful memory.

Graphiti fact search returns read-time activation metadata on facts: `retention`, `graphiti_relevance`, and `final_score`. Hippo uses these values as context for the LLM, not as a hard cutoff. The Graphiti MCP server still applies hard validity gates for expired, invalid, future-valid, and superseded facts in normal `temporal_mode="current"` searches.

## Importance

`remember` accepts optional `importance`, but importance is only for user-authored priority. Do not use it for classifier confidence, memory quality, or agent-estimated priority.

Semantics:

- Omitted `importance` means unrated/system-selected.
- `importance: 0` is the unrated sentinel for tool bridges that require a value.
- Positive values from `0.1` through `10.0` are explicit user ratings.

The server accepts `importance` for compatibility with user-authored rating flows, but Graphiti-backed writes do not receive numeric importance. Graphiti receives the classifier's categorical `memory_type`, which drives deterministic time-decay constants. Positive `importance` values remain a user-priority signal for clients that preserve them elsewhere; do not use them as Graphiti salience.

Examples:

```json
{ "content": "Automatically saved project workflow.", "importance": 0 }
```

is unrated/system-selected.

```json
{ "content": "User explicitly rated this memory through F8.", "importance": 7.4 }
```

is an explicit user rating, but Graphiti storage still uses categorical `memory_type` rather than numeric importance.

LLM config precedence:

- Recall: `HIPPO_RECALL_LLM_*`, then `HIPPO_LLM_*`, then `MEMORY_ROUTER_LLM_*`.
- Memory classification: `HIPPO_MEMORY_LLM_*`, then `HIPPO_LLM_*`, then `MEMORY_ROUTER_LLM_*`.
