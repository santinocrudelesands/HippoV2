# Store and Recall Your First Memory

This guide verifies the full Hippo path: classifier, policy, backend write, recall search, and memory brief.

## 1. Start Hippo

Use Docker Compose:

```bash
cp .env.example .env
docker compose up --build
```

Or run Hippo natively from `hippo/` after creating `hippo/.env` and `graphiti/mcp_server/.env`.

## 2. Check Liveness

```bash
curl http://localhost:8766/health
```

Expected HTTP response:

```json
{
  "status": "ok",
  "name": "hippo"
}
```

This checks Hippo process liveness only. Use the MCP `health` tool for backend readiness.

## 3. Store a User Preference

Call `remember` with a global preference:

```json
{
  "content": "User prefers concise, direct answers.",
  "scope": "global",
  "project_id": "global",
  "source": "user_message",
  "current_task": "Store first test preference"
}
```

Expected routing:

- type: `preference`
- backend: `mem0`
- scope: `global`

## 4. Store a Project Fact

Call `remember` with a project procedure:

```json
{
  "content": "In Hippo, TypeScript checks run from hippo/ with npm run typecheck.",
  "scope": "project",
  "project_id": "graphical-mem0",
  "source": "assistant_summary",
  "current_task": "Store first test project fact"
}
```

Expected routing:

- type: `procedure` or `project_config`
- backend: `graphiti`
- scope: `project`

## 5. Recall the Preference

```json
{
  "query": "user communication preferences",
  "scope": "global",
  "project_id": "global",
  "budget_tokens": 500
}
```

Expected result:

- `memory_brief` includes the concise/direct preference after indexing completes.
- `sources` identifies the backend.
- `route` explains which backend results were included.

## 6. Recall the Project Fact

```json
{
  "query": "Hippo TypeScript check command",
  "scope": "project",
  "project_id": "graphical-mem0",
  "budget_tokens": 500
}
```

Expected result:

- `memory_brief` includes the TypeScript check command after indexing completes.
- `sources` should point to Graphiti for the project fact.

## Troubleshooting

- If `remember` returns `needs_confirmation`, inspect `validated_decision.reason`.
- If `remember` returns `skipped`, check whether the candidate is temporary, low-confidence, unknown, or secret-like.
- If recall is empty, check `backend_errors`, run MCP `health`, and retry after backend indexing completes.
- If a Graphiti-backed memory is not found, confirm the same `project_id` was used for remember and recall.
