# Docker Compose

Run these commands from `Hippo-Project/hippo`. Copy the Compose example before running Docker:

```bash
cp .env.compose.example .env
```

Then edit `.env` and replace every blank or placeholder value with the values for your machine and accounts. Do not run the stack with the example placeholders unless you are only checking Compose syntax.

Required values:

- `MEM0_API_KEY`: your hosted Mem0 API key.
- `HIPPO_MEMORY_LLM_BASE_URL`: OpenAI-compatible endpoint for durable memory classification.
- `HIPPO_MEMORY_LLM_API_KEY`: API key for the memory classifier endpoint.
- `HIPPO_MEMORY_LLM_MODEL`: model used for durable memory classification.
- `HIPPO_RECALL_LLM_BASE_URL`: OpenAI-compatible endpoint for fast recall intent classification.
- `HIPPO_RECALL_LLM_MODEL`: model used for recall intent classification.
- `NEO4J_URI`: Neo4j Aura or other Neo4j URI for Graphiti.
- `NEO4J_PASSWORD`: Neo4j password.
- `GRAPHITI_OPENAI_API_KEY`: API key for Graphiti's OpenAI-compatible LLM endpoint.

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

If port `8000` or `8766` is already in use, override the published host ports:

```bash
HIPPO_PORT=18766 GRAPHITI_MCP_PORT=18000 docker compose up --build
```

This changes only the host ports. Hippo still reaches Graphiti through Docker's internal network at `http://graphiti-mcp:8000/mcp`.

For a clean clone, start both Compose services from the self-contained legacy `hippo/` directory. Avoid mixing a Hippo container from this project with a Graphiti container from another Compose project unless you also put both containers on the same Docker network and give Graphiti the `graphiti-mcp` network alias.

## Docker Networking

Inside a container, `localhost` means the container itself. If a dependency runs on your Mac, such as Ollama on port `11434`, use `host.docker.internal` instead:

```env
HIPPO_RECALL_LLM_BASE_URL=http://host.docker.internal:11434/v1
GRAPHITI_OPENAI_API_URL=http://host.docker.internal:11434/v1
GRAPHITI_EMBEDDER_OPENAI_API_URL=http://host.docker.internal:11434/v1
```

## Docker Services

`docker-compose.yml` defines two local services:

- `hippo`: Node 22 image built from `Dockerfile`; publishes the top-level MCP router.
- `graphiti-mcp`: Python image built from `graphiti/mcp_server/docker/Dockerfile.standalone`; serves Graphiti MCP and connects to external Neo4j.

Mem0 is not a local service in this setup. It remains external through the hosted MCP URL.
