# Classify Without Writing

## Use Case

Preview a routing decision before storing memory.

## Tool Call

```json
{
  "content": "In Hippo, OpenCode should call Hippo instead of Mem0 and Graphiti directly.",
  "scope": "project",
  "project_id": "graphical-mem0",
  "source": "explicit",
  "current_task": "Preview routing decision"
}
```

## Expected Result

```json
{
  "would_store": true,
  "validated_decision": {
    "backend": "graphiti",
    "type": "decision"
  }
}
```

## What To Notice

`classify_memory` is useful for debugging classifier behavior because it applies deterministic policy but does not write to Mem0 or Graphiti.
