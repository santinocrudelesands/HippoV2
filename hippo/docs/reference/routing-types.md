# Routing Types

Hippo classifies each candidate memory into a type. Type determines policy behavior and usually determines backend.

| Type | Usual Backend | Example | Notes |
|---|---|---|---|
| `preference` | Mem0 | User prefers concise answers. | Usually global |
| `user_profile` | Mem0 | User works mostly in TypeScript. | Usually global |
| `project_config` | Graphiti | Hippo uses Graphiti MCP at `http://localhost:8000/mcp`. | Project or repo scoped |
| `procedure` | Graphiti | Run `npm test` from `hippo/`. | Project or repo scoped |
| `decision` | Graphiti | README remains unchanged while docs are split out. | Project scoped |
| `bug_root_cause` | Graphiti | Recall failed because the wrong `project_id` was used. | Project scoped and verified |
| `entity_fact` | Graphiti | Hippo routes durable project facts to Graphiti. | Project scoped relationship/fact |
| `temporary` | none | Current debugging hypothesis. | Skipped |
| `secret` | none | API keys, passwords, tokens. | Skipped and canonical memory cleared |
| `unknown` | confirmation | Ambiguous candidate. | Requires review |

## Backend Correction

Deterministic policy corrects backend choices:

- `preference` and `user_profile` are forced to Mem0 unless routed to `both`.
- `project_config`, `procedure`, `decision`, `bug_root_cause`, and `entity_fact` are forced to Graphiti unless routed to `both`.
- `temporary`, `secret`, and many `unknown` cases do not write.
