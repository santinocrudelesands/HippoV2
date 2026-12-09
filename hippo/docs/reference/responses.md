# Responses

This page documents response semantics that matter to callers.

## Remember Response

`remember` returns classifier output, policy output, and backend write results.

```ts
{
  status: "stored" | "skipped" | "needs_confirmation" | string;
  raw_decision: MemoryDecision;
  validated_decision: MemoryDecision;
  writes: Record<string, unknown>;
}
```

Important statuses:

- `stored`: Hippo accepted the memory and the selected backend write completed or was accepted.
- `skipped`: deterministic policy rejected storage.
- `needs_confirmation`: deterministic policy requires review before writing.

Graphiti writes may return a queued processing message. That means the backend accepted the episode, not necessarily that recall indexing is complete.

`importance` remains accepted as input for explicit user-rating compatibility, but the current `remember` response does not include normalized importance. Graphiti-backed writes use categorical `memory_type` metadata instead of numeric importance.

## Classify Response

`classify_memory` returns:

```ts
{
  raw_decision: MemoryDecision;
  validated_decision: MemoryDecision;
  would_store: boolean;
}
```

`would_store` is true only when the validated decision is `store` and the backend is not `none`.

## Recall Response

`recall` returns:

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

`raw_results` appears only when `debug: true`.

## Importance Input Semantics

The `remember` input accepts optional importance:

- omitted or `0` means unrated/system-selected;
- a positive value from `0.1` through `10.0` means explicitly user-rated.

Example input:

```json
{ "content": "Automatically saved project workflow.", "importance": 0 }
```

The memory is unrated/system-selected. The current response does not include a normalized importance field.

Example input:

```json
{ "content": "User explicitly rated this memory through F8.", "importance": 7.4 }
```

The memory is explicitly user-rated, but Graphiti-backed writes still use categorical `memory_type` metadata rather than numeric importance.

## Health Response Meaning

A healthy `health` response means:

- the memory classifier is configured;
- the recall classifier is configured;
- Graphiti MCP is reachable and connected to Neo4j;
- Mem0 MCP is reachable with the configured API key.

## Recall Response Meaning

`recall` returns a compact memory brief, source metadata, and routing information. Recall starts backend searches in parallel, then uses recall-intent classification to decide whether Mem0 results, Graphiti results, both, or neither should be included.

`searched_backends` reports searches that started. `included_backends` reports which backend results were used in the final brief. `ignored_backends` reports requests that were aborted or intentionally ignored after intent selection.

When `debug: true`, Graphiti facts in `raw_results` may include read-time activation attributes: `retrieval_count`, `last_retrieved_at`, `retention`, `graphiti_relevance`, and `final_score`. These fields are metadata for interpretation and diagnostics. Hippo does not apply a score cutoff based on `final_score`.
