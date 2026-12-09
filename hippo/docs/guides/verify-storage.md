# Verify Storage

Use this guide when you need to know whether a memory was actually stored and where it landed.

## What `remember` Proves

A successful `remember` response proves Hippo accepted the request, validated the routing decision, and attempted the selected backend write.

It does not always prove downstream async indexing has completed. Graphiti writes can be queued for processing.

## Verification Levels

| Level | What It Proves | How |
|---|---|---|
| Router decision | Hippo classified and validated the memory | Inspect `raw_decision` and `validated_decision` |
| Backend write accepted | Backend accepted the write request | Inspect `writes` |
| Recallable memory | Memory is indexed enough to retrieve | Call `recall` with matching `scope` and `project_id` |
| Backend-specific persistence | Exact backend contains the memory | Inspect backend directly when debugging |

## Recommended Workflow

1. Call `remember`.
2. Check `status`.
3. Check `validated_decision.backend`.
4. Check `writes` for backend acceptance.
5. Call `recall` with a targeted query.
6. If recall is empty, check `backend_errors` and MCP `health`.
7. If exact storage matters, inspect the downstream backend.

## Interpreting Common Outcomes

| Outcome | Meaning | Next Step |
|---|---|---|
| `status: "stored"` and recall finds it | Normal success | No action |
| `status: "stored"` but recall empty | Indexing delay, query mismatch, wrong scope/project, or backend issue | Retry targeted recall and check health |
| `status: "needs_confirmation"` | Policy requires user review | Inspect conflict/type/reason |
| `status: "skipped"` | Policy rejected storage | Inspect `validated_decision.reason` |
| Backend write has queued message | Graphiti accepted async processing | Wait and recall again |

## Project ID Warning

Use the same `project_id` for remember and recall. Without `project_id`, Graphiti writes use `group_id = scope`, while Graphiti recall uses the configured default group. That can make memories harder to retrieve.
