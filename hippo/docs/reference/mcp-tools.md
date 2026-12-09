# MCP Tools

Hippo exposes a Streamable HTTP MCP server at `POST /mcp`. The server name is `hippo` and the current version is `0.1.0`.

OpenCode and other MCP clients should call Hippo as the single memory endpoint. Do not configure Hippo, Mem0, and Graphiti as peer memory servers for normal use, because that bypasses Hippo's routing and safety policy.

## Transport

- Endpoint: `POST /mcp`
- Body limit: `1mb`
- Session behavior: stateless; Hippo creates a fresh MCP server per request.
- `GET /mcp`: returns HTTP 405 with `{ "error": "Use POST /mcp for Streamable HTTP MCP." }`.

If Hippo fails before headers are sent, it returns a JSON-RPC internal error:

```json
{
  "jsonrpc": "2.0",
  "error": {
    "code": -32603,
    "message": "Internal server error"
  },
  "id": null
}
```

## Tool List

- `remember`: classify candidate memory and store it in Mem0, Graphiti, both, or neither.
- `recall`: search memory and return a compact brief.
- `classify_memory`: classify and apply policy without writing.
- `dream_review`: inspect memory cleanup candidates and save a pending two-step maintenance plan.
- `dream_apply`: apply explicitly confirmed actions from a saved dream review.
- `amnesia`: preview and explicitly apply topic-based deletion for exact Mem0/Graphiti IDs.
- `health`: check classifier configuration plus backend reachability.

## `remember`

Classifies candidate memory, validates it through deterministic policy, and writes it to the selected backend.

### Input Schema

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `content` | string | yes | none | Candidate durable memory. Minimum length: 1. |
| `scope` | `global` \| `project` \| `repo` \| `session` | no | `project` | Memory scope. |
| `project_id` | string | no | none | Stable project/group identifier. Strongly recommended for project and repo memory. |
| `source` | `user_message` \| `assistant_summary` \| `tool_result` \| `explicit` | no | `explicit` | Where the candidate came from. |
| `current_task` | string | no | none | Context to help classification. |
| `importance` | number | no | omitted | Explicit user-provided rating from `0` to `10`. `0` means unrated. |
| `force` | boolean | no | `false` | Can override ask/skip only when safe and canonical memory exists. |

### Example Request

```json
{
  "content": "User prefers concise, direct answers.",
  "scope": "global",
  "project_id": "global",
  "source": "user_message",
  "current_task": "Store user communication preference"
}
```

### Response Semantics

| Status | Meaning |
|---|---|
| `stored` | Policy approved storage and selected backend write completed or was accepted. |
| `skipped` | Policy rejected storage. |
| `needs_confirmation` | Policy returned `ask`; caller should review before writing. |
| other decision | Response status can mirror non-store classifier decisions. |

Response includes:

```ts
{
  status: string;
  raw_decision: MemoryDecision;
  validated_decision: MemoryDecision;
  writes: Record<string, unknown>;
}
```

`importance` is accepted as input for compatibility with explicit user-rating flows, but the current response does not include a normalized `importance` field. Graphiti-backed writes receive categorical `memory_type` metadata rather than numeric importance.

### Force Notes

`force: true` only upgrades `ask` or `skip` to `store` when:

- content is not classified as secret;
- type is not `secret`;
- `canonical_memory` exists.

It does not override secret rejection.

## `classify_memory`

Runs classification and deterministic policy without writing to a backend.

Use this as a dry run when debugging routing or policy behavior.

### Input Schema

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `content` | string | yes | none | Candidate durable memory. Minimum length: 1. |
| `scope` | `global` \| `project` \| `repo` \| `session` | no | `project` | Memory scope. |
| `project_id` | string | no | none | Stable project/group identifier. |
| `source` | `user_message` \| `assistant_summary` \| `tool_result` \| `explicit` | no | `explicit` | Where the candidate came from. |
| `current_task` | string | no | none | Context to help classification. |

### Response

```ts
{
  raw_decision: MemoryDecision;
  validated_decision: MemoryDecision;
  would_store: boolean;
}
```

`would_store` is true only when:

```ts
validated_decision.decision === "store" && validated_decision.backend !== "none"
```

## `recall`

Searches Mem0 and Graphiti in parallel, then includes the backend results selected by recall intent classification.

### Input Schema

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `query` | string | yes | none | Natural-language memory query. Minimum length: 1. |
| `scope` | `global` \| `project` \| `repo` \| `session` | no | `project` | Search scope. |
| `project_id` | string | no | none | Stable project/group identifier. Strongly recommended. |
| `budget_tokens` | integer | no | `500` | Accepted range: `100` to `4000`. Used by JSON recall-intent classification, not as a hard final brief limit. |
| `debug` | boolean | no | `false` | Include raw backend results when true. |

### Response

```ts
{
  memory_brief: string[];
  sources: Array<{
    backend: "mem0" | "graphiti";
    id: string;
    content: string;
  }>;
  route: {
    searched_backends: Array<"mem0" | "graphiti">;
    included_backends: Array<"mem0" | "graphiti">;
    intent_status: "used";
    reason: string;
    intent_reason: string;
    query_for_mem0: string;
    query_for_graphiti: string;
    expected_types: string[];
    entities: [];
    budget: {
      max_mem0_results: 5;
      max_graphiti_facts: 5;
      max_graphiti_nodes: 0;
    };
    ignored_backends: Array<"mem0" | "graphiti">;
  };
  backend_errors: Record<string, string>;
  raw_results?: unknown;
}
```

### Behavior Notes

- Hippo starts both backend searches speculatively.
- Recall intent controls inclusion, not which searches initially start.
- Graphiti node recall is enabled only for project/entity recall intent and disabled for preference-oriented recall.
- Final results are interleaved and deduplicated by normalized text.
- Empty recall is not always proof that no memory exists; check `backend_errors` and MCP `health`.
- With `debug: true`, Graphiti fact raw results may include `retention`, `graphiti_relevance`, and `final_score` attributes. These are LLM interpretation hints, not hard cutoffs.

## `dream_review`

Reviews memory cleanup candidates without mutating Mem0 or Graphiti. This is the first step of the two-step dream workflow. Reviews are saved to local Hippo state and expire after 24 hours so later `dream_apply` calls execute the exact reviewed action set instead of recomputing it.

The current collector reviews Graphiti episodes created in the requested time window, defaulting to the last 24 hours. Mem0 is not included in the time-window scan yet because the hosted Mem0 MCP contract currently needs a reliable project-scoped list/export path.

### Input Schema

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `scope` | `global` \| `project` \| `repo` \| `session` | no | `project` | Memory scope to inspect. |
| `project_id` | string | no | none | Stable project/group identifier. |
| `focus` | `all` \| `duplicates` \| `diagnostics` | no | `all` | Cleanup category to prioritize. |
| `hours` | integer | no | `24` | Number of recent hours to review. |
| `limit` | integer | no | `100` | Maximum Graphiti episodes to fetch before local time-window filtering. |

### Response Notes

The response includes executable `actions`, non-executable `blocked_actions`, `warnings`, and backend errors. Current MVP detection is conservative: Graphiti diagnostic episodes become `delete_graphiti_episode` actions with explicit approval required. Mem0 cleanup is reported as unavailable until Hippo has configured time-window listing and delete support.

## `dream_apply`

Applies selected actions from a saved `dream_review`. It refuses to run without `confirm: true`. Use either explicit `action_ids` or `apply_all_safe`, not both.

### Input Schema

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `review_id` | string | yes | none | Review ID returned by `dream_review`. |
| `action_ids` | string[] | no | none | Specific executable action IDs to apply. |
| `apply_all_safe` | boolean | no | `false` | Apply only actions marked both `safe` and `apply_all_eligible`. |
| `confirm` | boolean | yes | none | Must be `true`. |

### Safety Notes

- Review/apply is the default mode today, but the same action model supports future automatic runs.
- Automatic mode should execute only actions with `safety: "safe"` and `apply_all_eligible: true`.
- Global-scope cleanup, conflict resolution, Graphiti provenance deletion, and user-rated memories should require explicit action IDs.
- Graphiti fact UUIDs stay in `source_ids`; destructive Graphiti cleanup uses `episode_ids` so fact IDs are never passed to `delete_episode` by mistake.
- If multiple selected actions target the same Graphiti episode ID, `dream_apply` executes the first delete and skips the duplicates before calling Graphiti.

## `amnesia`

Safely forget memories related to a topic through Hippo. This is a two-step tool: preview first, then apply exact candidate objects with confirmation.

### Input Schema

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| `topic` | string | yes | none | Topic to search for and forget. |
| `mode` | `preview` \| `apply` | no | `preview` | Whether to search candidates or delete selected candidates. |
| `scope` | `global` \| `project` \| `repo` \| `session` | no | `project` | Scope used for Mem0 filtering. |
| `project_id` | string | no | none | Stable project/group identifier for both backends. |
| `max_mem0` | integer | no | `20` | Maximum Mem0 search results in preview. |
| `max_graphiti_facts` | integer | no | `20` | Maximum Graphiti fact results in preview. |
| `max_graphiti_nodes` | integer | no | `10` | Maximum Graphiti nodes returned as context only. |
| `candidates` | array | apply only | none | Exact candidates returned by preview, or a user-selected subset. |
| `confirm` | boolean | apply only | `false` | Must be `true` for deletion. |

### Candidate Shape

```ts
{
  ref: string;
  kind: "mem0_memory" | "graphiti_fact" | "graphiti_episode";
  backend: "mem0" | "graphiti";
  id: string;
  summary?: string;
}
```

### Safety Notes

- `preview` never deletes.
- `apply` refuses to run unless `confirm: true` and `candidates` is non-empty.
- Graphiti nodes are returned only as context and are never deletion candidates.
- Hippo deletes `mem0_memory` with downstream `delete_memory`, `graphiti_fact` with `delete_entity_edge`, and `graphiti_episode` with `delete_episode`.
- Replacement writes should happen before destructive cleanup.

## `health`

Checks classifier configuration plus backend reachability.

### Input Schema

```json
{}
```

### Response

```ts
{
  status: "ok" | "degraded" | "error";
  memory_classifier: {
    configured: boolean;
    base_url: string | null;
    model: string | null;
  };
  recall_classifier: {
    configured: boolean;
    base_url: string | null;
    model: string | null;
    intent_mode: string;
  };
  graphiti: {
    ok: boolean;
    result?: unknown;
    error?: string;
  };
  mem0: {
    ok: boolean;
    configured_api_key: boolean;
    result?: unknown;
    error?: string;
  };
}
```

Use this for readiness. The HTTP `/health` endpoint is liveness only.
