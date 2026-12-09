# Secret Rejection

## Use Case

Show that credential-like content should not be stored.

## Candidate

```json
{
  "content": "OPENAI_API_KEY=sk-example-secret",
  "scope": "project",
  "project_id": "graphical-mem0",
  "source": "tool_result",
  "current_task": "Accidental secret candidate"
}
```

## Expected Behavior

Hippo policy should reject the memory:

```json
{
  "status": "skipped",
  "validated_decision": {
    "decision": "skip",
    "backend": "none",
    "canonical_memory": null
  }
}
```

## What To Notice

Do not submit secrets to Hippo. Policy attempts to reject secrets, but callers should avoid sending them in the first place.
