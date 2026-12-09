# Conflict Handling

Hippo does not use a simple last-write-wins rule for conflicting memories.

## Write-Time Policy

When the memory classifier marks a candidate memory as conflicting, Hippo checks the conflict policy before storing.

- If a memory conflicts and does not clearly supersede the existing memory, Hippo requires review instead of storing it.
- If a memory conflicts and is classified as superseding existing memory, Hippo can store it.
- Secrets are always skipped.
- Temporary context is skipped.
- Unknown memory types require review.

## Backend Behavior

Mem0 receives user-level memories such as preferences and profile facts. Hippo's write policy should prevent ambiguous preference conflicts from being silently stored.

Graphiti receives project and entity memories. Graphiti can preserve temporal facts and provenance, so newer facts can supersede older facts rather than simply erase history.

## Recall-Time Interpretation

When recalled memories conflict, treat positive importance as a user-priority signal when deciding which relevant memories matter most.

- Do not treat unrated memories as low-value; they are system-selected durable context, just not user-ranked.
- When a rated and unrated memory conflict, prefer the rated memory unless the unrated memory is newer, more specific, or clearly supersedes it.
- When two rated memories conflict, consider recency, specificity, and rating together.
- Ask the user when the conflict affects an important decision.
