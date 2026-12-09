# Memory Routing

Hippo uses both Mem0 and Graphiti because they are good at different kinds of memory. Using only one backend forces unrelated memory types into the same shape.

## Backend Responsibilities

Mem0 stores personal and assistant-facing memory:

- stable user preferences;
- communication style;
- cross-project habits;
- profile-like facts that should follow the user across workspaces;
- simple semantic recall over compact memory snippets.

Graphiti stores project and system knowledge:

- technical procedures;
- architecture decisions;
- service configuration;
- bug root causes;
- entity relationships;
- temporal facts with provenance;
- facts that are scoped to a project or repository.

## Hippo's Role

Hippo adds the missing routing layer:

- one MCP endpoint for OpenCode instead of multiple memory tools;
- classifier-backed storage decisions so each memory lands in the right backend;
- deterministic policy checks to reject secrets, temporary notes, and low-value memories;
- parallel recall from both backends for lower latency;
- recall-intent classification so the final answer includes the backend results that fit the query;
- independent health reporting for classifier, Mem0, and Graphiti layers.

The result is a split-memory system: personal memory stays personal, project knowledge stays project-scoped, and OpenCode does not need to know which backend is responsible for each fact.

## Storage Policy

Hippo exposes `remember` for candidate memory storage. The memory classifier decides whether content should be stored in Mem0, Graphiti, both, or neither. Deterministic policy then enforces safety and backend placement.

Policy behavior:

- Secrets and credential-like content are rejected.
- Temporary context is rejected.
- Low-confidence decisions are skipped or require confirmation.
- Unknown memory types require confirmation.
- User-level memories are corrected to Mem0 unless routed to both.
- Project and entity memories are corrected to Graphiti unless routed to both.
- Store decisions without canonical memory are rejected.
