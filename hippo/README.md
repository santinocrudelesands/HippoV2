<p align="center">
  <img src="assets/Hippo_Logo.png" width="180">
</p>

<h1 align="center">Hippo</h1>

Hippo is a local memory router for OpenCode. It exposes one MCP endpoint, classifies candidate memories with an LLM, and routes durable memories to the right backend:

- Mem0 for user preferences, profile memories, and cross-project assistant behavior.
- Graphiti for project facts, technical procedures, system configuration, architecture decisions, and entity relationships.

OpenCode talks only to Hippo. Hippo hides the backend split and presents a small MCP tool surface for remembering, recalling, classifying, forgetting, maintaining, and checking health.

## Why Hippo

Mem0 and Graphiti are useful for different kinds of memory. A Mem0-only setup tends to flatten project knowledge into preference-like notes. A Graphiti-only setup is heavier than necessary for everyday user preferences.

Hippo uses both and adds the missing routing layer:

- one MCP endpoint for OpenCode instead of multiple memory tools;
- classifier-backed storage decisions so each memory lands in the right backend;
- deterministic policy checks to reject secrets, temporary notes, and low-value memories;
- deterministic Graphiti time-decay metadata for project memories without using LLM numeric salience;
- parallel recall from both backends for lower latency;
- safe topic-based forgetting through `amnesia` preview/apply;
- two-step memory maintenance through `dream_review` and `dream_apply`;
- independent health reporting for classifier, Mem0, and Graphiti layers.

Compared with agent-local memory systems like the provider-style memory used in Hermes, Hippo is designed as a shared memory router rather than a single agent's memory manager. That gives it a few practical advantages:

- memory semantics are centralized, so every client gets the same classification, routing, safety, and conflict behavior;
- project knowledge is not flattened into personal preference snippets just because the backend is convenient;
- user preferences, project procedures, architecture decisions, bug root causes, and entity relationships can each use the backend that fits their shape;
- agents do not need to know when to call Mem0, when to call Graphiti, or how to preserve graph-oriented project context;
- the memory layer can evolve independently from any one agent runtime.

The result is a split-memory system: personal memory stays personal, project knowledge stays project-scoped, and OpenCode does not need to know which backend is responsible for each fact.

## Architecture

```text
OpenCode
  -> Hippo MCP router
      -> Memory classifier LLM
      -> Recall intent LLM
      -> Mem0 hosted MCP API
      -> Graphiti MCP server
          -> Neo4j Aura or another Neo4j database
```

Project layout:

- `hippo/`: this self-contained legacy stack: the Node/TypeScript server, Graphiti source, Docker Compose setup, assets, and legacy documentation.
- `HippoV2/`: the independent clean-slate, Markdown-first implementation.

Within this legacy `hippo/` directory, `graphiti/` is the project-knowledge backend and `docs/` contains the legacy documentation.

## Quickstart

From the legacy `hippo/` directory, create a Docker Compose env file:

```bash
cp .env.compose.example .env
```

Fill in the required Mem0, Neo4j, and LLM values, then start the stack:

```bash
docker compose up --build
```

Default endpoints:

- Hippo MCP: `http://localhost:8766/mcp`
- Hippo liveness: `http://localhost:8766/health`
- Graphiti MCP: `http://localhost:8000/mcp`
- Graphiti liveness: `http://localhost:8000/health`

HTTP health endpoints are liveness checks only. Use Hippo's MCP `health` tool for classifier and backend readiness.

For native setup, environment details, and troubleshooting, see [Quickstart](docs/quickstart.md), [Docker Compose](docs/guides/docker-compose.md), and [Native development](docs/guides/native-development.md).

## MCP Tools

Hippo exposes seven MCP tools:

- `remember`: classify a candidate memory and store it in Mem0, Graphiti, both, or neither.
- `recall`: search Mem0 and Graphiti in parallel, classify which results are useful, and return a compact memory brief.
- `classify_memory`: run the memory classifier and deterministic storage policy without writing.
- `dream_review`: review recent memory cleanup candidates and save a pending maintenance plan without mutating backends.
- `dream_apply`: apply explicitly confirmed actions from a saved dream review.
- `amnesia`: preview and explicitly apply topic-based deletion for exact Mem0/Graphiti IDs.
- `health`: check classifier configuration plus Graphiti and Mem0 reachability.

Forgetting is intentionally two-step. `amnesia` with `mode: "preview"` searches Mem0 and Graphiti for a topic and returns exact deletion candidates. `amnesia` with `mode: "apply"` refuses to delete unless `confirm: true` and explicit preview candidate objects are supplied. Graphiti nodes returned during preview are context only, not deletion candidates.

Graphiti recall applies hard temporal validity gates for expired, invalid, future-valid, and superseded facts, then returns Graphiti-ranked facts with read-time activation metadata (`retention`, `graphiti_relevance`, and `final_score`) for the consuming LLM to interpret. These scores are not a hard cutoff and do not replace Graphiti relevance ordering. Hippo still accepts `importance` for user-authored priority, but Graphiti writes receive categorical `memory_type` metadata instead of numeric importance.

Dream maintenance is also two-step. `dream_review` defaults to Graphiti episodes created in the last 24 hours, records a review ID, and marks each proposed action with a safety level. `dream_apply` requires `confirm: true` and either explicit action IDs or `apply_all_safe`. Mem0 time-window cleanup is not enabled yet because Hippo still needs a reliable project-scoped Mem0 list/export contract for broad maintenance scans; topic-based Mem0 deletion is available through `amnesia` when exact memory IDs are returned by preview.

See [MCP tools](docs/reference/mcp-tools.md) for full schemas, response shapes, and transport details.

## Documentation

- [Docs home](docs/index.md)
- [Architecture](docs/concepts/architecture.md)
- [Memory routing](docs/concepts/memory-routing.md)
- [Mem0 vs Graphiti](docs/concepts/mem0-vs-graphiti.md)
- [Scopes and projects](docs/concepts/scopes-and-projects.md)
- [Recall behavior](docs/concepts/recall-behavior.md)
- [Importance](docs/concepts/importance.md)
- [First memory guide](docs/guides/first-memory.md)
- [Verify storage](docs/guides/verify-storage.md)
- [Environment variables](docs/reference/environment-variables.md)
- [Backend contracts](docs/reference/backend-contracts.md)
- [Security and privacy](docs/operations/security-and-privacy.md)

## Development

Run Hippo directly from `hippo/`:

```bash
cd hippo
npm install
npm run build
npm start
```

Development mode:

```bash
cd hippo
npm run dev
```

Useful checks:

```bash
cd hippo
npm test
npm run typecheck
```

See [Testing](docs/development/testing.md) and [Repository layout](docs/development/repository-layout.md) for more.

## Repository Hygiene

The repo intentionally ignores local secrets, dependency folders, build outputs, Python caches, and local Mem0 reference checkouts. Never commit `.env` files; commit `.env.example` templates only.
