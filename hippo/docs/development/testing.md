# Testing

Run Hippo checks from the self-contained legacy `hippo/` directory:

```bash
npm install
npm run build
```

For development mode:

```bash
npm run dev
```

Use the health endpoints to verify the running services:

```bash
curl http://localhost:8766/health
curl http://localhost:8000/health
```

Then use Hippo's MCP `health` tool from OpenCode to confirm classifier and backend reachability.

## Unit Checks

Hippo TypeScript checks:

```bash
npm test
npm run typecheck
```

Graphiti MCP time-decay checks require the Graphiti Python dev environment:

```bash
cd graphiti
uv sync --extra dev
uv run pytest mcp_server/tests/test_time_decay.py
```

If `pydantic_settings` is missing, the Graphiti dev dependencies have not been synced yet.
