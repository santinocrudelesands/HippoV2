# Scopes

Supported scopes:

```ts
"global" | "project" | "repo" | "session"
```

| Scope | Durability | Backend Impact | Use For |
|---|---|---|---|
| `global` | Cross-project | Mem0 metadata or Graphiti group fallback if used | User preferences and assistant behavior |
| `project` | Project-level | Mem0 metadata, Graphiti group via `project_id` | Product decisions and workflows |
| `repo` | Repository-level | Mem0 metadata, Graphiti group via `project_id` | Build/test commands and repo conventions |
| `session` | Current session | Usually skipped unless explicitly useful | Short-lived context |

Prefer using `project_id` with `project` and `repo` memories.
