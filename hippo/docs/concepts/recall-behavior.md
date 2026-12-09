# Recall Behavior

Recall is speculative and parallel. Hippo starts Mem0 search and recall intent together, then uses recall intent to decide which Graphiti searches are needed and which backend results should appear in the final brief.

## Flow

```text
recall query
  -> start Mem0 search
  -> start recall intent classifier
  -> start Graphiti fact search and optional node search
  -> include selected backend results
  -> fall back when selected backend is empty or classifier fails
  -> interleave, deduplicate, and return brief
```

## Backend Searches

Hippo starts both searches speculatively:

- Mem0 search with `top_k: 5`, `threshold: 0.1`, `rerank: false`, and metadata filters.
- Graphiti fact search with `max_facts: 5` and optional `group_ids`.
- Graphiti node search with `max_nodes: 3` only when recall intent expects project or entity knowledge.

The route reports both backends in `searched_backends` because both searches are started.

Graphiti node recall is disabled unless the recall intent predicts one of these project/entity memory types:

- `project_config`
- `procedure`
- `decision`
- `bug_root_cause`
- `entity_fact`

For those queries, Hippo asks Graphiti for up to three node summaries in addition to facts:

```json
{
  "max_graphiti_nodes": 3
}
```

Preference and user-profile recall keeps node search disabled because those memories are expected to live in Mem0 and do not usually need graph context.

## Graphiti Temporal Activation

Graphiti fact recall uses deterministic read-time activation metadata based on the fact's categorical `memory_type`, timestamps, and bounded successful-use count.

In normal `temporal_mode="current"`, Graphiti hard-excludes facts that are:

- expired;
- invalid;
- not yet valid;
- superseded.

For returned facts, Graphiti updates `retrieval_count` and `last_retrieved_at`, then exposes these attributes in raw/debug results:

- `retention`: MemoryBank-style time-decay activation.
- `graphiti_relevance`: order-based approximation of Graphiti's original relevance.
- `final_score`: `graphiti_relevance * retention`.

`final_score` is an interpretation hint for the LLM. It is not a hard cutoff and Hippo does not use it to rerank facts; Graphiti relevance order remains the selection order after hard temporal gates.

For historical inspection, Graphiti supports `temporal_mode="historical"`, which disables hard temporal exclusions and sets `retention` to `1.0`.

## Intent Modes

`HIPPO_RECALL_INTENT_MODE=letter` is the default.

The classifier returns one character:

- `m`: include Mem0 only.
- `g`: include Graphiti only.
- `b`: include both.
- `n`: include neither.

`HIPPO_RECALL_INTENT_MODE=json` returns:

```ts
{
  include_mem0: boolean;
  include_graphiti: boolean;
  expected_types: string[];
  reason: string;
}
```

Any value other than exact `json` behaves like `letter`.

## Abort and Fallback

- If intent selects only Mem0 and Mem0 returns non-empty results, Hippo aborts the Graphiti request.
- If intent selects only Graphiti and Graphiti returns non-empty results, Hippo aborts the Mem0 request.
- If the selected backend is empty, Hippo waits for the other backend and includes fallback results if available.
- If intent classification fails, Hippo falls back to both backends.
- If intent selects neither, both backend requests are aborted and `ignored_backends` includes both.

## Deduplication

Hippo interleaves Mem0 and Graphiti results, then deduplicates by normalized text:

- lower-case;
- trim;
- remove leading `- ` or `* `;
- collapse whitespace;
- strip trailing `.`, `!`, or `?`.

Similar memories from both backends may collapse into one final brief item.

## Budget Notes

`budget_tokens` is part of the recall input and is used by JSON recall-intent classification. It does not currently enforce final token count, backend result count, or final `memory_brief` length.

Current fixed limits:

- Mem0 results: 5.
- Graphiti facts: 5.
- Graphiti nodes: 0 for preference/user-profile/broad fallback queries, 3 for project/entity queries.
- Final included items: up to 8.
