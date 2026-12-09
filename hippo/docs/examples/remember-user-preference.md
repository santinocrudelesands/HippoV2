# Remember a User Preference

## Use Case

Store a stable user communication preference that should follow the user across projects.

## Tool Call

```json
{
  "content": "User prefers concise, direct answers.",
  "scope": "global",
  "project_id": "global",
  "source": "user_message",
  "current_task": "Store user communication preference"
}
```

## Expected Routing

| Field | Expected Value |
|---|---|
| type | `preference` |
| backend | `mem0` |
| scope | `global` |
| sensitivity | `safe` or `personal` |

## What To Notice

Preferences belong in Mem0 because they are personal and cross-project. They do not need graph structure.
