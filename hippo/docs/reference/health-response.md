# Health Response

Hippo has two health surfaces: HTTP liveness endpoints and the MCP `health` tool.

## HTTP Health

`GET /health` and `GET /healthz` return process liveness only:

```json
{
  "status": "ok",
  "name": "hippo"
}
```

They do not check classifier configuration, Mem0 reachability, Graphiti reachability, or Neo4j readiness.

## MCP Health Tool

The MCP `health` tool checks:

- memory classifier configuration;
- recall classifier configuration;
- Graphiti MCP reachability and database status through Graphiti `get_status`;
- Mem0 MCP reachability through Mem0 `list_entities`;
- Mem0 API key configuration.

Response shape:

```ts
{
  status: "ok" | "degraded" | "error";
  memory_classifier: {
    configured: boolean;
    base_url: string | null;
    model: string | null;
  };
  recall_classifier: {
    configured: boolean;
    base_url: string | null;
    model: string | null;
    intent_mode: string;
  };
  graphiti: {
    ok: boolean;
    result?: unknown;
    error?: string;
  };
  mem0: {
    ok: boolean;
    configured_api_key: boolean;
    result?: unknown;
    error?: string;
  };
}
```

## Status Meaning

| Status | Meaning |
|---|---|
| `ok` | Both classifiers are configured and both backend health checks succeed |
| `degraded` | At least one backend is healthy but not all required checks pass |
| `error` | Neither backend is healthy, or classifiers are unconfigured and both backends fail |

## Graphiti Health Note

Graphiti's HTTP `/health` endpoint is liveness only:

```json
{
  "status": "healthy",
  "service": "graphiti-mcp"
}
```

Hippo's MCP `health` uses Graphiti `get_status` for database readiness.
