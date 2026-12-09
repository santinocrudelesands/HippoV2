# OpenCode Setup

OpenCode is configured in `.opencode/opencode.json` to call Hippo at `http://localhost:8766/mcp`.

For normal memory operations, configure OpenCode to call Hippo as the single memory endpoint. Do not configure Hippo, Mem0, and Graphiti as peer memory servers unless you are intentionally debugging backend behavior.

Default endpoints:

- Hippo MCP: `http://localhost:8766/mcp`
- Hippo health: `http://localhost:8766/health`
- Graphiti MCP: `http://localhost:8000/mcp`
- Graphiti health: `http://localhost:8000/health`

If OpenCode cannot reach Hippo, confirm:

- Hippo is running and `curl http://localhost:8766/health` works.
- `.opencode/opencode.json` points to the same host port you published.
- If you changed `HIPPO_PORT` to publish `18766`, update OpenCode to `http://localhost:18766/mcp`.

Use Hippo's MCP `health` tool from OpenCode after startup. A healthy response means:

- the memory classifier is configured;
- the recall classifier is configured;
- Graphiti MCP is reachable and connected to Neo4j;
- Mem0 MCP is reachable with the configured API key.

## Expected Tools

OpenCode should see these Hippo tools:

- `remember`
- `recall`
- `classify_memory`
- `health`

If you see raw Mem0 or Graphiti tools instead of Hippo tools, check the OpenCode MCP configuration and remove direct backend memory servers for normal use.

## Alternate Port

If you publish Hippo on a different host port, update the MCP URL accordingly:

```text
http://localhost:18766/mcp
```
