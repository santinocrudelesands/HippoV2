# MCP Tools

Hippo uses domain authority:

- Mem0 is authoritative for personal preferences and profile memory.
- Graphiti is authoritative for project, relational, and temporal memory.
- Wiki Markdown is authoritative for ingested documents and reference material.
- The local Markdown memory collection is an operation ledger and recovery backup. It is not the live truth store.

## Tools

- `remember`: classify and route memory, durably journal a pending ledger operation, write to the selected authority, then record returned IDs and completion/failure.
- `recall`: query live domain authorities and Wiki. Set `include_ledger_fallback: true` to include explicitly stale backup content. Use `authorities: ["mem0"]`, `["graphiti"]`, or both to override automatic routing. `temporal_mode` selects current or historical retrieval; memory and Wiki have separate source/character budgets. Results expose deterministic score components and policy versions.
- `classify_memory`: classifier and policy result without mutation.
- `propose_memories`: create an inactive review proposal.
- `review`: approve, reject, archive, supersede, or merge a proposal. Every mutation requires `confirmed: true`; archive/supersede/merge also require exact `target_ids`.
- `ingest`: ingest one safe local text/Markdown source as authoritative Wiki knowledge.
- `wiki_source_status`: compare source hashes and filesystem state without mutation.
- `wiki_lint`: perform a tolerant deterministic Wiki health scan.
- `wiki_catalog`: catalog page kinds, summaries, malformed-page count, memories, and proposal counts.
- `wiki_index_preview`: render the derived Wiki index without writing it.
- `wiki_index_rebuild`: atomically write `wiki/index.md`; requires `confirmed: true`.
- `propose_wiki_page`: store an evidence-backed taxonomy draft in the separate inactive Wiki proposal inbox.
- `review_wiki_page`: approve, reject, or dispute a Wiki draft; every action requires `confirmed: true`, and only approval publishes.
- `wiki_changes`: query structured Wiki lifecycle audit events.
- `wiki_log_rebuild`: regenerate `wiki/log.md` from `audit.jsonl`; requires `confirmed: true`.
- `wiki_maintenance_next`: rank deterministic maintenance actions without writing knowledge.
- `amnesia_preview`: list Hippo-managed ledger entries and exact known backend references without mutation.
- `amnesia_apply`: journal pending intent, mutate/delete the live authoritative backend object, verify the mutation returned, then archive or delete the ledger entry. Requires confirmation.
- `reconcile_preview`: read-only consistency plan. Issues distinguish `missing`, `stale`, `orphan`, and `uncheckable`, including exact `missing_refs` when known.
- `reconcile_apply`: preserve valid references and replace only known-missing references. Requires confirmation.
- `hippo_reconcile_job` is a scheduled LangGraph workflow, not an MCP tool: it runs preview, deterministic/model review, approved apply, and final reporting. Its local reviewer is configured separately in `.env.reconcile`; see `docs/operations/reconciliation-job.md`.
- `health`: readiness for the operation ledger, Wiki, proposals, local indexes, classifier, and bounded authority probes.

## Recall packet

Stable packet fields are `memory_brief`, `sources`, `knowledge_context`, `route`, `follow_up_actions`, and `backend_errors`.

Every memory source identifies:

- `backend`: `mem0`, `graphiti`, or `ledger`;
- `authority`: the domain that owns live truth (`mem0`, `graphiti`, or `ledger` for ledger-only temporary operations);
- `management`: `hippo_managed` or `external_untracked`;
- `freshness`: `live` or `stale_backup`;
- `backend_reference`: the live Mem0/Graphiti object ID when available;
- `canonical_id`: compatibility name for the Hippo ledger/operation ID when mapped;
- `why_selected` and `match`: deterministic ranking explanation.

Unmapped authority results can be returned as `external_untracked`. Hippo does not claim archive, reconciliation, or deletion control over them. Scoped external results are accepted only when the backend itself supplies matching scope/project metadata; query constraints are never copied into a result.

`route.backend_states` distinguishes `disabled`, `not_configured`, `searched`, `included`, and `error`. The ledger is disabled unless `include_ledger_fallback` is explicitly true. Ranking prefers live authority data over duplicate stale ledger content before applying source and character budgets.

Wiki matches remain in `knowledge_context` because Wiki pages are documents rather than interchangeable memory objects. LangSmith Studio shows Wiki retrieval as a dedicated `search_wiki` recall node feeding `finalize_packet`.
