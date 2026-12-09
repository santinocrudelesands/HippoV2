# Hippo Documentation

Hippo is a local memory router for OpenCode. It exposes one MCP endpoint, classifies candidate memories with an LLM, and routes durable memories to the right backend.

- Mem0 stores user preferences, profile memories, and cross-project assistant behavior.
- Graphiti stores project facts, technical procedures, system configuration, architecture decisions, and entity relationships.

OpenCode talks only to Hippo. Hippo hides the backend split and presents a small MCP tool surface for remembering, recalling, classifying, forgetting, maintaining, and checking health.

## Choose Your Path

- New user: start with [Quickstart](quickstart.md), then [store and recall your first memory](guides/first-memory.md).
- Agent or tool integrator: read [MCP tools](reference/mcp-tools.md), [responses](reference/responses.md), and [backend contracts](reference/backend-contracts.md).
- Operator: read [Docker Compose](guides/docker-compose.md), [environment variables](reference/environment-variables.md), [health response](reference/health-response.md), and [troubleshooting](guides/troubleshooting.md).
- Contributor: read [repository layout](development/repository-layout.md), [testing](development/testing.md), and [policy decisions](reference/policy-decisions.md).
- Debugger: read [health checks](guides/health-checks.md), [verify storage](guides/verify-storage.md), and [recall behavior](concepts/recall-behavior.md).

## Common Tasks

- [Store and recall your first memory](guides/first-memory.md)
- [Preview routing without writing](reference/mcp-tools.md#classify_memory)
- [Forget memories about a topic](reference/mcp-tools.md#amnesia)
- [Verify which backend stored a memory](guides/verify-storage.md)
- [Connect OpenCode to Hippo](guides/opencode-setup.md)
- [Run Hippo with Docker Compose](guides/docker-compose.md)
- [Run Hippo natively](guides/native-development.md)
- [Troubleshoot backend reachability](guides/troubleshooting.md)

## What Hippo Is

Hippo is a memory router. Agents call Hippo, not Mem0 or Graphiti directly. Hippo classifies candidate memories, applies deterministic safety and routing policy, writes to the selected backend, and recalls from both backends through one MCP interface.

## What Hippo Is Not

- Hippo is not a replacement for Mem0 or Graphiti.
- Hippo is not the graph schema authoring layer.
- Hippo does not expose every backend-specific Graphiti or Mem0 knob through its public MCP tools.
- Hippo's HTTP `/health` endpoint is liveness only; use the MCP `health` tool for readiness.
- A successful `remember` response does not necessarily prove downstream async indexing is complete.

## Start Here

- [Quickstart](quickstart.md): run Hippo and Graphiti locally.
- [Architecture](concepts/architecture.md): understand the system shape and repository layout.
- [Memory routing](concepts/memory-routing.md): understand why Hippo uses both Mem0 and Graphiti.
- [OpenCode setup](guides/opencode-setup.md): connect OpenCode to Hippo.

## Concepts

- [Architecture](concepts/architecture.md)
- [Memory routing](concepts/memory-routing.md)
- [Mem0 vs Graphiti](concepts/mem0-vs-graphiti.md)
- [Conflict handling](concepts/conflict-handling.md)
- [Importance](concepts/importance.md)
- [Scopes and projects](concepts/scopes-and-projects.md)
- [Memory lifecycle](concepts/memory-lifecycle.md)
- [Classifier policy](concepts/classifier-policy.md)
- [Recall behavior](concepts/recall-behavior.md)

## Guides

- [OpenCode setup](guides/opencode-setup.md)
- [Docker Compose](guides/docker-compose.md)
- [Native development](guides/native-development.md)
- [Health checks](guides/health-checks.md)
- [Troubleshooting](guides/troubleshooting.md)
- [First memory](guides/first-memory.md)
- [Verify storage](guides/verify-storage.md)
- [Memory quality](guides/memory-quality.md)

## Reference

- [Environment variables](reference/environment-variables.md)
- [MCP tools](reference/mcp-tools.md)
- [Responses](reference/responses.md)
- [Routing types](reference/routing-types.md)
- [Scopes](reference/scopes.md)
- [Backend contracts](reference/backend-contracts.md)
- [Policy decisions](reference/policy-decisions.md)
- [Errors](reference/errors.md)
- [Health response](reference/health-response.md)

## Examples

- [Remember a user preference](examples/remember-user-preference.md)
- [Remember a project fact](examples/remember-project-fact.md)
- [Recall before work](examples/recall-before-work.md)
- [Classify without writing](examples/classify-without-writing.md)
- [Conflict resolution](examples/conflict-resolution.md)
- [Secret rejection](examples/secret-rejection.md)

## Operations

- [Security and privacy](operations/security-and-privacy.md)
- [Observability](operations/observability.md)

## Development

- [Testing](development/testing.md)
- [Repository layout](development/repository-layout.md)
