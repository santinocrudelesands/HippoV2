# Environment Variables

## Runtime Modes

There are two supported runtime modes, and they read different env files:

- Native development: `hippo/.env` is read by Hippo, and `graphiti/mcp_server/.env` is read by Graphiti MCP when that server is started from its directory.
- Repo-root Docker Compose: root `.env` is read by `docker compose` and supplies variables to both the `hippo` and `graphiti-mcp` containers.

The checked-in root `.env.example` is a Docker Compose template. It is not used by native Hippo unless you explicitly copy or source it yourself.

## Native Hippo Example

Native Hippo commonly uses:

```env
GRAPHITI_MCP_URL=http://localhost:8000/mcp
MEM0_MCP_URL=https://mcp.mem0.ai/mcp
MEM0_API_KEY=your-real-mem0-key
HIPPO_MEMORY_LLM_BASE_URL=https://your-openai-compatible-endpoint/v1
HIPPO_MEMORY_LLM_API_KEY=your-classifier-key
HIPPO_MEMORY_LLM_MODEL=cx/gpt-5.5
HIPPO_RECALL_LLM_BASE_URL=http://localhost:11434/v1
HIPPO_RECALL_LLM_API_KEY=ollama
HIPPO_RECALL_LLM_MODEL=qwen2.5:1.5b
```

## Graphiti MCP Example

Graphiti MCP commonly uses:

```env
NEO4J_URI=neo4j+s://your-database-id.databases.neo4j.io
NEO4J_USER=neo4j
NEO4J_PASSWORD=your-real-password
NEO4J_DATABASE=neo4j
OPENAI_API_KEY=ollama
OPENAI_API_URL=http://localhost:11434/v1
MODEL_NAME=qwen2.5:7b-instruct
EMBEDDER_OPENAI_API_KEY=ollama
EMBEDDER_OPENAI_API_URL=http://localhost:11434/v1
EMBEDDER_MODEL=nomic-embed-text
EMBEDDER_DIMENSIONS=768
```

## Docker Compose Required Values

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

## Docker Networking Values

Inside a container, `localhost` means the container itself. If a dependency runs on your Mac, such as Ollama on port `11434`, use `host.docker.internal` instead:

```env
HIPPO_RECALL_LLM_BASE_URL=http://host.docker.internal:11434/v1
GRAPHITI_OPENAI_API_URL=http://host.docker.internal:11434/v1
GRAPHITI_EMBEDDER_OPENAI_API_URL=http://host.docker.internal:11434/v1
```

## Hippo Variables

- `HIPPO_PORT`: container-internal Hippo port, default `8766`.
- `MEMORY_ROUTER_PORT`: legacy fallback used by server config, but the Express HTTP listener uses `HIPPO_PORT` or `8766`. Do not rely on `MEMORY_ROUTER_PORT` to change the public listener port.
- `MEM0_MCP_URL`: Mem0 MCP endpoint, default `https://mcp.mem0.ai/mcp`.
- `MEM0_API_KEY`: Mem0 API key sent as `Authorization: Token ...`.
- `GRAPHITI_MCP_URL`: Graphiti MCP endpoint. Compose sets this to `http://graphiti-mcp:8000/mcp`.
- `HIPPO_MEMORY_LLM_BASE_URL`, `HIPPO_MEMORY_LLM_API_KEY`, `HIPPO_MEMORY_LLM_MODEL`: durable memory classifier config.
- `HIPPO_RECALL_LLM_BASE_URL`, `HIPPO_RECALL_LLM_API_KEY`, `HIPPO_RECALL_LLM_MODEL`: recall intent classifier config.
- `HIPPO_LLM_BASE_URL`, `HIPPO_LLM_API_KEY`, `HIPPO_LLM_MODEL`: shared fallback LLM config used when memory-specific or recall-specific values are missing.
- `MEMORY_ROUTER_LLM_BASE_URL`, `MEMORY_ROUTER_LLM_API_KEY`, `MEMORY_ROUTER_LLM_MODEL`: legacy fallback LLM config.
- `HIPPO_RECALL_INTENT_MODE`: `letter` or `json`, default `letter`.
- `HIPPO_LLM_TIMEOUT_MS`: classifier timeout in milliseconds.
- `MEMORY_ROUTER_LLM_TIMEOUT_MS`: legacy fallback timeout.

## LLM Precedence

Memory classification uses the first complete value in this order:

1. `HIPPO_MEMORY_LLM_*`
2. `HIPPO_LLM_*`
3. `MEMORY_ROUTER_LLM_*`

Recall intent classification uses the first complete value in this order:

1. `HIPPO_RECALL_LLM_*`
2. `HIPPO_LLM_*`
3. `MEMORY_ROUTER_LLM_*`

Timeout precedence:

1. `HIPPO_LLM_TIMEOUT_MS`
2. `MEMORY_ROUTER_LLM_TIMEOUT_MS`
3. `15000`

`HIPPO_RECALL_INTENT_MODE` supports `letter` and `json`. Any value other than exact `json` behaves like `letter`.

## Graphiti Variables

- `NEO4J_URI`, `NEO4J_USER`, `NEO4J_PASSWORD`, `NEO4J_DATABASE`: Neo4j connection settings.
- `GRAPHITI_GROUP_ID`: default Graphiti group id.
- `GRAPHITI_OPENAI_API_KEY`, `GRAPHITI_OPENAI_API_URL`, `GRAPHITI_MODEL_NAME`: Graphiti LLM settings.
- `GRAPHITI_EMBEDDER_MODEL`, `GRAPHITI_EMBEDDER_OPENAI_API_URL`: Graphiti embedder settings.
- `MCP_ALLOWED_HOSTS`: allowed hosts for Graphiti MCP transport. Compose includes `localhost:*`, `127.0.0.1:*`, `graphiti-mcp:8000`, and `host.docker.internal:8000`.
- `SEMAPHORE_LIMIT`: Graphiti concurrency limit.

## Compose Port Behavior

In Docker Compose, `HIPPO_PORT` controls the host port published to your machine. The Hippo container still listens internally on `8766`:

```yaml
ports:
  - "${HIPPO_PORT:-8766}:8766"
environment:
  HIPPO_PORT: "8766"
```

Similarly, `GRAPHITI_MCP_PORT` controls the host port for Graphiti MCP, while containers communicate over the internal Docker network.

## Endpoint Examples

For Neo4j Aura, use the real Aura URI and credentials:

```env
NEO4J_URI=neo4j+s://your-database-id.databases.neo4j.io
NEO4J_USER=neo4j
NEO4J_PASSWORD=your-real-password
NEO4J_DATABASE=neo4j
```

For hosted Mem0, keep the default URL and set the API key:

```env
MEM0_MCP_URL=https://mcp.mem0.ai/mcp
MEM0_API_KEY=your-real-mem0-key
```

Never commit `.env` files. Commit `.env.example` files only.
