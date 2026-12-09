# Conflict Resolution

## Use Case

A new memory appears to contradict an existing memory.

## Existing Memory

```text
User prefers detailed, expansive answers.
```

## New Candidate

```json
{
  "content": "User prefers concise answers from now on.",
  "scope": "global",
  "project_id": "global",
  "source": "user_message",
  "current_task": "Update communication preference"
}
```

## Expected Behavior

If the classifier determines the new memory clearly supersedes the old one, Hippo can store it.

If the conflict is ambiguous, Hippo returns `needs_confirmation` and does not write until reviewed.

## What To Notice

Hippo does not use a universal last-write-wins rule. Conflict handling depends on whether the new memory clearly supersedes existing memory.
