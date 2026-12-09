# Architecture

Hippo is a local memory router for OpenCode. It exposes one MCP endpoint, classifies candidate memories with an LLM, and routes durable memories to the right backend.

```text
OpenCode
  -> Hippo MCP router
      -> Memory classifier LLM
      -> Recall intent LLM
      -> Mem0 hosted MCP API
      -> Graphiti MCP server
          -> Neo4j Aura or another Neo4j database
```

OpenCode talks only to Hippo. Hippo hides the backend split and presents a small MCP tool surface for remembering, recalling, classifying, forgetting, maintaining, and checking health.

## Project Sections

`Hippo-Project` has two top-level application directories:

- `hippo/`: this self-contained legacy stack.
- `HippoV2/`: the independent clean-slate Markdown-first implementation.

Inside legacy `hippo/`, `graphiti/` is the project-knowledge backend. An optional `mem0/` checkout is ignored reference material and is not part of the committed Docker runtime.

Hippo does not import local code from `mem0/`. It talks to Mem0 over HTTP MCP using `MEM0_MCP_URL`, which defaults to `https://mcp.mem0.ai/mcp`.

Graphiti stores project memories as text episodes and extracted facts. Hippo sends a categorical `memory_type` to Graphiti; Graphiti uses that type plus timestamps and bounded successful-use counts to compute read-time activation metadata. Numeric `importance` is accepted for compatibility at the tool boundary, but Graphiti time decay does not use user importance or LLM-generated salience scores.

## Docker Services

`docker-compose.yml` defines two local services:

- `hippo`: Node 22 image built from `Dockerfile`; publishes the top-level MCP router.
- `graphiti-mcp`: Python image built from `graphiti/mcp_server/docker/Dockerfile.standalone`; serves Graphiti MCP and connects to external Neo4j.

Mem0 is not a local service in this setup. It remains external through the hosted MCP URL.
