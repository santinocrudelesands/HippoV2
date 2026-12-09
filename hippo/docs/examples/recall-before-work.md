# Recall Before Work

## Use Case

Before coding or debugging, recall prior project decisions, procedures, pitfalls, and successful workflows.

## Tool Call

```json
{
  "query": "Hippo test commands; prior setup pitfalls; memory routing decisions",
  "scope": "project",
  "project_id": "graphical-mem0",
  "budget_tokens": 1000,
  "debug": false
}
```

## Expected Response Shape

```json
{
  "memory_brief": [
    "- In graphical-mem0, ..."
  ],
  "sources": [
    {
      "backend": "graphiti",
      "id": "...",
      "content": "..."
    }
  ],
  "route": {
    "searched_backends": ["mem0", "graphiti"],
    "included_backends": ["graphiti"]
  },
  "backend_errors": {}
}
```

## What To Notice

`searched_backends` usually includes both backends because Hippo searches speculatively. `included_backends` tells you which backend results made it into the final brief.
