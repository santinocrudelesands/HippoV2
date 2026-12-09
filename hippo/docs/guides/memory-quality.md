# Memory Quality

Good memory is durable, compact, verified, and useful for a future agent or user.

## Good Candidate Memories

- Stable user preference.
- Durable project decision.
- Verified bug root cause and fix.
- Repeatable workflow.
- Service relationship.
- Non-obvious setup detail.
- Source-quality or tool-quality lesson.

## Bad Candidate Memories

- Secrets, tokens, passwords, private keys, or credentials.
- Raw logs or large stack traces.
- One-off temporary context.
- Guesses or unverified hypotheses.
- Vague notes like `the tool worked`.
- Large documents copied wholesale.

## Examples

| Bad | Better |
|---|---|
| The test failed. | In Hippo, `npm test` from `hippo/` verifies server recall behavior and Graphiti memory-type metadata. |
| Graphiti was weird. | Graphiti `/health` is liveness only; use Graphiti `get_status` through Hippo MCP health for Neo4j readiness. |
| User likes short stuff. | User prefers concise, direct answers. |
| There was a Docker issue. | In Docker Compose, dependencies running on the Mac must use `host.docker.internal`, not `localhost`, from inside containers. |

## Canonical Memory Style

Write durable memory as a final fact, not as raw notes.

Good:

```text
In Hippo, OpenCode should call Hippo's MCP endpoint rather than Mem0 and Graphiti directly for normal memory operations.
```

Avoid:

```text
We talked about OpenCode maybe needing Hippo instead of the other stuff.
```
