# ADR 0001: Canonical Markdown Memory Layer

- Status: Superseded by [ADR 0002](0002-domain-authority-ledger.md)
- Date: 2026-07-16

> Historical note: this ADR describes the original Markdown-canonical design. ADR 0002 changes the live authority model to Mem0/Graphiti/Wiki with Markdown as an operation ledger and backup.

## Context

Hippo V2 is a clean-slate implementation. It does not reuse the old Hippo source code. It retains the architectural split where Mem0 is the external projection for personal/profile memory and Graphiti is the external projection for project, entity, and temporal memory. This split is described in [Architecture](../concepts/architecture.md) and [Memory Routing](../concepts/memory-routing.md).

Making downstream services the durable stores would limit local inspection, review, portability, and recovery. Link's [memory contract](https://gowtham0992.github.io/link/memory-contract.html) and [security model](https://gowtham0992.github.io/link/security.html) demonstrate a useful local-first alternative based on inspectable Markdown, review-gated mutation, provenance, and bounded recall.

Hippo also needs a separate knowledge layer for source-backed notes. Knowledge may inform memory proposals, but broad source material must not automatically become durable memory.

## Decision

Hippo will introduce a configurable local memory workspace containing canonical Markdown records for approved durable memories.

1. An approved memory is written to canonical Markdown before any derived backend write.
2. Mem0, Graphiti, and local indexes are projections or acceleration layers, not the canonical source of truth.
3. Source-backed knowledge pages remain separate from durable memory and are never promoted automatically.
4. A durable write requires an explicit user request, a safe classifier and policy result, or explicit review approval.
5. Canonical record metadata includes provenance and backend references so derived copies can be reconciled.
6. If a derived backend write fails after Markdown succeeds, Hippo retains the canonical record and reports the partial failure.
7. If the canonical Markdown write fails, Hippo does not write derived copies.
8. Secret-like content remains rejected before any durable or backend write.

The initial implementation adds the workspace configuration, metadata schema, and Markdown store without changing the production `remember` or `recall` paths.

## Consequences

### Positive

- Humans and agents can inspect durable memory without backend-specific tooling.
- Canonical records can be versioned, backed up, moved, and re-indexed.
- Mem0 and Graphiti outages do not erase the local source of truth.
- Derived stores can be reconciled from explicit backend references.
- Knowledge ingestion and durable memory retain a clear trust boundary.

### Costs and risks

- Hippo must prevent divergent local and projected records.
- Writes require ordering, partial-success semantics, and reconciliation tooling.
- Local files contain sensitive data and require filesystem protections and safe logging.
- Concurrent updates need atomic write and conflict safeguards.

## Non-goals

This decision does not:

- replace Mem0 or Graphiti;
- migrate existing backend data automatically;
- introduce automatic transcript mining;
- create a hosted synchronization service;
- add a full wiki UI;
- change the current MCP tool behavior in the first implementation increment.

## References

- [Hippo Architecture](../concepts/architecture.md)
- [Hippo Memory Routing](../concepts/memory-routing.md)
- [Hippo Security and Privacy](../operations/security-and-privacy.md)
- [Link project](https://gowtham0992.github.io/link/)
- [Link memory contract](https://gowtham0992.github.io/link/memory-contract.html)
- [Link security model](https://gowtham0992.github.io/link/security.html)
