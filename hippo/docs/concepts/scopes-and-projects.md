# Scopes and Projects

Scopes decide where a memory should apply. `project_id` decides which project or graph group should own project-scoped memory.

Use the narrowest scope that remains useful. A project-specific command saved globally can pollute future projects.

## Scope Values

| Scope | Use For | Example |
|---|---|---|
| `global` | Stable user preferences and cross-project assistant behavior | User prefers concise, direct answers. |
| `project` | Durable decisions, procedures, facts, and workflows for one project | Hippo routes project facts to Graphiti. |
| `repo` | Repository-specific build, test, or deployment details | Run `npm test` from `hippo/`. |
| `session` | Short-lived context useful only during the current task | Current hypothesis while debugging. |

## Project IDs

`project_id` should be a stable identifier for the product, repository, workspace, or memory group. For this repository, examples commonly use `graphical-mem0`.

Use `project_id` consistently. It affects recall and backend grouping.

## Backend Mapping

Mem0 receives scope and project information as metadata:

```json
{
  "source": "hippo",
  "type": "procedure",
  "scope": "project",
  "project_id": "graphical-mem0",
  "dedupe_key": "graphical-mem0:procedure:test"
}
```

Graphiti receives `group_id`:

```json
{
  "group_id": "graphical-mem0"
}
```

When writing to Graphiti, Hippo uses `project_id` when present, otherwise `scope`.

When recalling from Graphiti, Hippo sends `group_ids: [project_id]` when `project_id` is present. If `project_id` is omitted, Hippo sends `group_ids: null`, and Graphiti uses its configured default group.

This means Graphiti write and recall grouping can diverge when no `project_id` is supplied. Prefer passing `project_id` for project and repo memory.

## Decision Table

| Memory | Scope | `project_id` | Why |
|---|---|---|---|
| User prefers short answers | `global` | `global` | Applies across projects |
| Hippo routes durable project facts to Graphiti | `project` | `graphical-mem0` | Durable project fact |
| Run TypeScript tests from `hippo/` | `repo` | `graphical-mem0` | Repo-specific procedure |
| Current failing request ID | `session` | current project | Temporary context only |

## Common Mistakes

- Saving project commands as `global` memories.
- Omitting `project_id` for Graphiti-backed project facts.
- Using a different `project_id` for remember and recall.
- Storing session-only hypotheses as durable project decisions.
