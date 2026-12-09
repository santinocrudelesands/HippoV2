# Mem0 vs Graphiti

Hippo exists because Mem0 and Graphiti are good at different kinds of memory. Using only one backend forces unrelated memory types into the same shape.

## Mem0 Strengths

Mem0 is strongest for personal and assistant-facing memory:

- stable user preferences;
- communication style;
- cross-project habits;
- profile-like facts that should follow the user across workspaces;
- simple semantic recall over compact memory snippets.

## Graphiti Strengths

Graphiti is strongest for project and system knowledge:

- technical procedures;
- architecture decisions;
- service configuration;
- bug root causes;
- entity relationships;
- temporal facts with provenance;
- facts that are scoped to a project or repository.

## Why Not Mem0 Only?

A Mem0-only setup is simpler, but it tends to flatten project knowledge into preference-like notes. That makes it harder to preserve provenance, relationships, project scoping, and system facts like `Graphiti uses a dedicated Neo4j Aura database for this project`.

## Why Not Graphiti Only?

A Graphiti-only setup can represent relationships well, but it is heavier than necessary for everyday user preferences such as `prefer concise responses` or `use this communication style across projects`. Those memories do not need graph structure and are often better handled by a personal memory service.
