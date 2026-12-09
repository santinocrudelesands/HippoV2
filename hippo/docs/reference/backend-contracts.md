# Backend Contracts

Hippo's public contract is intentionally smaller than the full Mem0 or Graphiti APIs. Callers provide candidate memory to Hippo; Hippo decides the backend and writes using a stable mapping.

## Mem0 Write Contract

Hippo calls Mem0 MCP `add_memory` with:

```ts
{
  text: decision.canonical_memory,
  metadata: {
    source: "hippo",
    type: decision.type,
    scope,
    project_id: projectId,
    dedupe_key: decision.dedupe_key
  },
  source: "hippo"
}
```

Mem0 authentication uses:

```http
Authorization: Token ${MEM0_API_KEY}
```

These metadata keys matter because Hippo recall post-filters Mem0 results by `project_id` or `scope`.

## Graphiti Write Contract

Hippo calls Graphiti MCP `add_memory` with:

```ts
{
  name: decision.dedupe_key ?? "hippo",
  episode_body: decision.canonical_memory,
  source: "text",
  source_description: "hippo",
  group_id: project_id ?? scope,
  reference_time: new Date().toISOString(),
  memory_type: graphitiMemoryType(decision.type)
}
```

`graphitiMemoryType` maps Hippo's classifier type into Graphiti's time-decay vocabulary. Legacy `user_profile` maps to `preference`; legacy `temporary` maps to `temporary_tool_output`; `secret` and `unknown` fall back to `entity_fact` if they ever reach this adapter. Graphiti's `add_memory` still accepts `importance` for backward compatibility, but Hippo does not send it.

## Graphiti Recall Contract

Hippo calls Graphiti fact search with:

```ts
{
  query,
  group_ids: project_id ? [project_id] : null,
  max_facts: 5
}
```

Graphiti supports more search knobs, including date filtering, edge type filtering, centered search, and `temporal_mode`. Hippo recall uses Graphiti's default `temporal_mode="current"`, which applies hard validity gates and returns read-time activation metadata on facts. The `final_score` metadata is for LLM interpretation only; it is not a hard cutoff or a Hippo rerank signal.

## Public API Boundary

Do not add Graphiti graph schema knobs or Mem0-specific metadata knobs directly to Hippo's public MCP tools unless there is a clear product reason. Hippo's job is to provide a stable memory router contract.
