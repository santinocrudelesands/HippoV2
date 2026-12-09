# Wiki Knowledge Layer

The Wiki has two deliberately separate roles:

- `wiki/sources/` contains source-backed reference documents created by ingestion.
- The taxonomy folders (`concepts`, `entities`, `projects`, `procedures`, `decisions`, and `troubleshooting`) contain approved, evidence-backed human-readable projections. They are secondary to their cited Mem0, Graphiti, source, or Wiki evidence and never become live memory authority.

The Markdown memory collection under `wiki/memories/` remains Hippo's operation ledger rather than Wiki knowledge. Memory proposals and Wiki-page proposals also remain separate: Wiki drafts live under `wiki/inbox/wiki-pages/` and are not searchable until confirmed approval.

## Ingestion and freshness

Supported ingestion accepts regular `.md`, `.markdown`, and `.txt` files. It opens sources with no-follow semantics and reads metadata and content from the same file descriptor, rejecting symbolic links, oversized inputs, unsupported extensions, and secret-looking content. A SHA-256 content hash makes unchanged re-ingestion idempotent.

`wiki_source_status` compares canonical source metadata with the current file and reports `current`, `changed_on_disk`, `missing_source`, `unreadable_source`, or `unsupported` without mutating the page. Re-ingestion remains the explicit update operation.

## Provenance and review

Every page is labeled `source_backed`, `authority_backed`, `synthesized`, or `unverified`, with evidence references, review state, and optional structured related-page IDs. Legacy source pages are read as approved source-backed pages. Derived pages need evidence before approval; unreviewed and disputed derived pages are excluded from current recall.

`propose_wiki_page` stores a caller-supplied draft in the inactive Wiki proposal inbox. Hippo validates active Wiki/source evidence and locally resolvable memory evidence, while labeling remote authority references as uncheckable rather than pretending it verified them. `review_wiki_page` publishes only a confirmed approved draft; reject and dispute actions never publish a knowledge page. Review operations are serialized per proposal and target page, and publication uses an inactive staged page so interrupted approvals can be retried safely. Production runtimes also hold the workspace's exclusive writer lock, preventing competing processes from splitting proposal and page state.

Hippo does not generate drafts automatically from recalls, automatically promote Graphiti results, or log recall misses. Those shortcuts would let usage frequency or incomplete search results masquerade as truth.

## Inspection and projections

- `wiki_lint` reports malformed pages, stale or missing sources, duplicate hashes and IDs, overdue review, broken relationships, and empty taxonomy folders. One bad page does not abort the scan.
- `wiki_catalog` returns deterministic page summaries and lifecycle counts.
- `wiki_index_preview` renders a human-readable derived index without writing it; `wiki_index_rebuild` writes `wiki/index.md` atomically with confirmation.
- `wiki_changes` reads validated structured Wiki lifecycle events from a bounded recent window of `audit.jsonl` while reporting malformed lines and omitted older input; `wiki_log_rebuild` generates a bounded newest-first `wiki/log.md` projection with explicit omission counts.
- `wiki_maintenance_next` deterministically prioritizes lint findings and aged Wiki proposals. It does not synthesize knowledge.

Wiki search applies deterministic lifecycle and freshness ranking; retrieval frequency does not affect rank. Pages can be included in recall as `knowledge_context`. See [Deterministic temporal retrieval](deterministic-temporal-retrieval.md) for timestamp provenance, formulas, policy configuration, score explanations, and historical mode.

Atomic writers synchronize file contents before publication. If publication succeeds but the containing directory cannot be synchronized, mutation responses report a `durability_warning` instead of falsely reporting that no write occurred.
