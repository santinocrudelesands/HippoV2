# Health Checks

Check the public HTTP health endpoints:

```bash
curl http://localhost:8766/health
curl http://localhost:8000/health
```

If you used alternate host ports:

```bash
curl http://localhost:18766/health
curl http://localhost:18000/health
```

Then use Hippo's MCP `health` tool from OpenCode.

HTTP health endpoints are liveness checks only. They do not verify classifier configuration, Mem0 reachability, Graphiti reachability, or Neo4j readiness.

A healthy response means:

- the memory classifier is configured;
- the recall classifier is configured;
- Graphiti MCP is reachable and connected to Neo4j;
- Mem0 MCP is reachable with the configured API key.

## Graphiti Health

Graphiti's HTTP `/health` endpoint is also liveness only. It can return healthy even when Neo4j is unavailable.

Hippo's MCP `health` tool calls Graphiti `get_status`, which checks database connectivity by querying Neo4j.

## Partial Failure

If MCP `health` returns `degraded`, at least one backend is healthy but not all required checks passed. Use the per-backend `error` fields to identify the failing layer.
