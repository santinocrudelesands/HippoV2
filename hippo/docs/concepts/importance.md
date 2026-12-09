# Importance

`remember` accepts an optional `importance` value from `0` to `10`, but Hippo treats importance as user-authored priority only. It is not classifier confidence, memory quality, or an agent-estimated priority.

Agents should not infer or auto-assign importance for memories Hippo decides to save on its own. Automatic memories and agent learnings are unrated unless the user explicitly provides a rating.

## Semantics

- Omitted `importance` means unrated/system-selected.
- `importance: 0` also means unrated/system-selected. This sentinel exists because some chat tool bridges require an importance argument even when the MCP schema marks it optional.
- Positive values from `0.1` through `10.0` mean the user explicitly rated the memory, such as through F8 or by saying `Remember this with importance 5.6`.

## Examples

```json
{ "content": "User prefers concise responses.", "importance": 0 }
```

This is unrated/system-selected. Hippo does not store an importance attribute.

```json
{ "content": "User explicitly rated this memory through F8.", "importance": 7.4 }
```

This is a user-rated memory. Hippo accepts the value as user-authored priority, but Graphiti-backed writes still use categorical `memory_type` metadata instead of numeric importance.

## Storage Behavior

- Mem0 receives normal memory metadata such as `source`, `type`, `scope`, `project_id`, and `dedupe_key`.
- Graphiti receives `memory_type` metadata on extracted current facts. The type selects deterministic time-decay constants.
- Graphiti accepts `importance` for backward compatibility, but Hippo does not send numeric importance to Graphiti and Graphiti does not use it for salience.
- Current `remember` responses do not report a normalized importance field; callers should treat `importance` as input-only compatibility metadata unless a future response contract reintroduces it.

## Recall Behavior

- Treat positive importance as a user-priority signal when deciding which relevant memories matter most.
- Do not treat unrated memories as low-value; they are system-selected durable context, just not user-ranked.
- When a rated and unrated memory conflict, prefer the rated memory unless the unrated memory is newer, more specific, or clearly supersedes it.
- For Graphiti facts, also inspect recall metadata such as `retention`, `graphiti_relevance`, and `final_score` when available. These are read-time activation hints, not stored user importance.
