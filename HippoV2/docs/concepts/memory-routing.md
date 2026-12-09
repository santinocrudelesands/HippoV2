# Memory Routing

Every approved durable memory is journaled to the local ledger first, then routed to the live domain authority.

- Global preferences and profile facts route to Mem0.
- Project, repository, procedure, architecture, entity, and temporal facts route to Graphiti.
- Temporary or ledger-only records remain in the ledger and should not be treated as live authority data.
- Wiki pages are searched separately as source-backed document context.

Authority-write errors produce failed ledger operations with redacted error text. They do not claim that live memory was stored.

Recall fans out to configured live authorities by default, deduplicates normalized content, prefers live authority results over stale ledger backups, and applies source and character budgets. The ledger is searched only when `include_ledger_fallback: true` is set.

External authority results that cannot be mapped to a Hippo ledger operation are labeled `external_untracked`. Hippo can surface them as live authority data, but it does not claim archive/delete/reconciliation control over them.
