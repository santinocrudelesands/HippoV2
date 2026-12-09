# ADR 0002: Domain Authorities with Markdown Operation Ledger

- Status: Accepted
- Date: 2026-07-17

## Context

ADR 0001 introduced a canonical Markdown memory layer where Mem0 and Graphiti were derived projections. Review showed this created brittle invariants: every Graphiti fact and Mem0 result had to map back to an active Markdown record before it could be trusted, even though those systems can transform, consolidate, or emit facts with their own identities.

Hippo still needs local inspection, provenance, review history, exact backend references, retryability, and disaster recovery. Those benefits do not require Markdown to be the live truth store for every domain.

## Decision

Hippo V2 uses domain authorities with a durable Markdown operation ledger.

1. Mem0 is authoritative for personal preferences and profile facts.
2. Graphiti is authoritative for project, entity, relationship, and temporal facts.
3. Wiki Markdown is authoritative for ingested source-backed documents.
4. The local Markdown memory collection is an operation ledger and recovery backup.
5. Remember writes are ledger-first: pending operation, authority write, completed/failed ledger outcome.
6. Recall queries live authorities by default. Ledger recall is opt-in and labeled `stale_backup`.
7. External authority results that are not mapped to a Hippo ledger entry are labeled `external_untracked`.
8. Archive, hard-delete, and reconciliation mutate live authority objects first, then update ledger state.
9. Reconciliation preserves valid references and replaces only known-missing references.
10. Backend error text is redacted before entering the ledger, audit log, or tool response.

## Consequences

### Positive

- Hippo can use Mem0 and Graphiti as designed instead of forcing one-to-one Markdown projections.
- Live recall no longer depends on every Graphiti fact exposing a Markdown ID.
- The ledger still provides provenance, operation history, backend refs, tombstones, retries, and backups.
- Failed authority writes are durable and retryable without claiming live memory success.
- External backend data can be surfaced honestly without claiming Hippo lifecycle control.

### Costs and risks

- There is no single universal truth store for all memory domains.
- Backup replay may recreate different backend IDs or extracted facts.
- Operators must understand that ledger fallback can be stale.
- Archive/delete success depends on the live authority being reachable.
- Reconciliation must distinguish Hippo-managed, external, missing, uncheckable, and orphaned objects.

## Supersedes

This ADR supersedes ADR 0001 where it described Markdown as canonical source of truth and Mem0/Graphiti as projections. ADR 0001 remains historical context for workspace security, review gates, and local inspectability requirements.
