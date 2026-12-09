# Classifier Policy

Hippo combines LLM classification with deterministic policy. The classifier proposes what a candidate memory is. Policy decides what Hippo is allowed to do with it.

## Responsibilities

| Step | Controlled By | Examples |
|---|---|---|
| Classification | LLM | type, backend recommendation, canonical memory, conflict flag |
| Policy | Hippo code | reject secrets, force preferences to Mem0, force project facts to Graphiti |
| Backend write | Adapter/backend | Mem0 metadata write, Graphiti episode write |

## Classifier Output

The classifier returns:

```ts
{
  decision: "store" | "skip" | "ask" | "forget";
  backend: "mem0" | "graphiti" | "both" | "none";
  type: "preference" | "user_profile" | "project_config" | "procedure" | "decision" | "bug_root_cause" | "entity_fact" | "temporary" | "secret" | "unknown";
  confidence: number;
  canonical_memory: string | null;
  scope: "global" | "project" | "repo" | "session";
  entities: string[];
  sensitivity: "safe" | "personal" | "secret" | "unknown";
  conflict: boolean;
  conflict_policy: "none" | "supersedes_existing" | "conflicts_with_existing" | "needs_review";
  dedupe_key: string | null;
  reason: string;
}
```

## Deterministic Overrides

| Condition | Policy Result |
|---|---|
| `sensitivity === "secret"` or `type === "secret"` | Skip, clear backend, clear canonical memory |
| `confidence < 0.7` and sensitivity is `personal` | Ask, clear backend |
| `confidence < 0.7` otherwise | Skip, clear backend |
| `conflict === true` and conflict policy is not `supersedes_existing` | Ask, clear backend |
| `type === "temporary"` | Skip, clear backend |
| `type === "unknown"` | Ask, clear backend |
| Decision is not `store` | Clear backend |
| `preference` or `user_profile` routed away from Mem0 | Correct backend to Mem0 unless backend is `both` |
| Project/entity types routed away from Graphiti | Correct backend to Graphiti unless backend is `both` |
| Store decision has no canonical memory | Skip, clear backend |

## Force Behavior

`force: true` can upgrade `ask` or `skip` to `store` only when:

- the memory is not classified as secret;
- the type is not `secret`;
- `canonical_memory` exists.

`force: true` does not override secret rejection.
