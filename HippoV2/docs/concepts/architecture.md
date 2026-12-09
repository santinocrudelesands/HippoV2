# Architecture

Hippo V2 is a new implementation. The old Hippo codebase is context only and is not a dependency.

```text
MCP client
  -> Hippo V2 MCP tools
      -> LangGraph remember/recall workflows
          -> deterministic safety policy and classifier
          -> Markdown operation ledger and audit journal
          -> source-backed Wiki authority
          -> live domain-authority adapters
              -> Mem0 MCP for personal/profile memory
              -> Graphiti MCP for project/entity/temporal memory
```

The local Markdown memory collection is a durable operation ledger and recovery backup. It records intent, source refs, review outcomes, backend IDs, tombstones, and failure state. It is not the universal live truth store.

Live memory truth is domain-authoritative:

- Mem0 owns personal preferences and profile facts.
- Graphiti owns project, entity, relationship, and temporal facts and applies versioned deterministic retention during current recall.
- Wiki pages own ingested source-backed reference material and apply provenance-aware freshness; retrieval frequency does not affect rank.
- Historical recall keeps invalidated, stale, archived, and superseded content available for audit.

See [Deterministic temporal retrieval](deterministic-temporal-retrieval.md) for formulas, configuration, and score provenance.

Remember writes are ledger-first: Hippo records a pending operation, calls the selected authority, then stores the authority IDs and marks the operation completed or failed. Recall queries live authorities first. The ledger appears in recall only when `include_ledger_fallback` is explicitly requested and is labeled `stale_backup`.

Knowledge pages remain separate from memory operations and are never promoted automatically.
