# Remember a Project Fact

## Use Case

Store a durable project procedure or configuration fact.

## Tool Call

```json
{
  "content": "In Hippo, TypeScript checks run from hippo/ with npm run typecheck.",
  "scope": "project",
  "project_id": "graphical-mem0",
  "source": "assistant_summary",
  "current_task": "Record project test procedure"
}
```

## Expected Routing

| Field | Expected Value |
|---|---|
| type | `procedure` or `project_config` |
| backend | `graphiti` |
| scope | `project` |
| group_id | `graphical-mem0` |

## What To Notice

Project procedures belong in Graphiti because they are project-scoped and may relate to tools, services, files, and future debugging workflows.
