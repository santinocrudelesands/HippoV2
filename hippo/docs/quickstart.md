# Quickstart

The legacy Hippo stack is self-contained under `Hippo-Project/hippo`. Run the following commands from that directory unless a step says otherwise.

## Prerequisites

- Node.js for native Hippo development.
- Docker and Docker Compose for the Compose setup.
- A hosted Mem0 API key.
- A Neo4j Aura or compatible Neo4j database for Graphiti.
- OpenAI-compatible LLM endpoints for Hippo classification and Graphiti extraction.

## Local Endpoints

Default endpoints:

- Hippo MCP: `http://localhost:8766/mcp`
- Hippo health: `http://localhost:8766/health`
- Graphiti MCP: `http://localhost:8000/mcp`
- Graphiti health: `http://localhost:8000/health`

OpenCode is configured in `../.opencode/opencode.json` to call Hippo at `http://localhost:8766/mcp`.

## Docker Compose

For Docker Compose only, copy the Compose example before running Docker:

```bash
cp .env.compose.example .env
```

Then edit `.env` and replace every blank or placeholder value with the values for your machine and accounts. Do not run the stack with the example placeholders unless you are only checking Compose syntax.

Build and run the stack:

```bash
docker compose up --build
```

Run in the background:

```bash
docker compose up --build -d
```

Stop the stack:

```bash
docker compose down
```

## Native Development

For the native setup, create or edit the service-specific env files instead:

```bash
cp .env.example .env
cp graphiti/mcp_server/.env.example graphiti/mcp_server/.env
```

Run Hippo directly from the current `hippo/` directory:

```bash
npm install
npm run build
npm start
```

This reads `.env`. Docker Compose uses the same local `.env`, normally created from `.env.compose.example`.

For development mode:

```bash
npm run dev
```

Hippo expects Graphiti and Mem0 endpoints from environment variables in `.env`. Without Docker, `GRAPHITI_MCP_URL` usually points to `http://localhost:8000/mcp`.

## Verify Health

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

## Next Steps

- [Store and recall your first memory](guides/first-memory.md)
- [Connect OpenCode](guides/opencode-setup.md)
- [Understand memory routing](concepts/memory-routing.md)
- [Verify storage](guides/verify-storage.md)
- [Read the MCP tool reference](reference/mcp-tools.md)
