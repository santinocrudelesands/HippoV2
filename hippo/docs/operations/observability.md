# Observability

Hippo exposes lightweight process health plus deeper MCP health checks.

## Liveness

Use HTTP health endpoints to check whether processes are alive:

```bash
curl http://localhost:8766/health
curl http://localhost:8766/healthz
curl http://localhost:8000/health
```

These are not full readiness checks.

## Readiness

Use Hippo's MCP `health` tool to check:

- classifier configuration;
- recall classifier configuration;
- Mem0 reachability;
- Graphiti MCP reachability;
- Neo4j status through Graphiti `get_status`.

## Useful Logs

For Docker Compose:

```bash
docker compose logs hippo
docker compose logs graphiti-mcp
```

Graphiti logs are useful for:

- Neo4j connection failures;
- LLM endpoint failures;
- MCP allowed-host failures;
- queued episode processing.

Hippo logs are useful for:

- MCP request failures;
- classifier failures;
- backend `fetch failed` errors;
- server startup and port issues.

## Recall Diagnostics

Set `debug: true` on `recall` when diagnosing recall behavior. Inspect:

- `route.searched_backends`;
- `route.included_backends`;
- `route.ignored_backends`;
- `route.intent_reason`;
- `backend_errors`;
- `sources`.

## Partial Outages

Hippo can return partial recall results when one backend fails and the other succeeds. Check `backend_errors` before assuming missing memory means no memory exists.
