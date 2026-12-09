# Native Development

There are two supported runtime modes, and they read different env files:

- Native development: `.env` is read by Hippo, and `graphiti/mcp_server/.env` is read by Graphiti MCP when that server is started from its directory.
- Legacy-stack Docker Compose: `.env` in `Hippo-Project/hippo` is read by `docker compose` and supplies variables to both containers.

The checked-in `.env.compose.example` is the Docker Compose template. Native Hippo's template is `.env.example`.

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

This reads `.env`.

For development mode:

```bash
npm run dev
```

Hippo expects Graphiti and Mem0 endpoints from environment variables in `.env`. Without Docker, `GRAPHITI_MCP_URL` usually points to `http://localhost:8000/mcp`.
