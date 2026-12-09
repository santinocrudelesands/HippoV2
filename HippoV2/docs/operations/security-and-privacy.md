# Security and Privacy

- Workspace directories are tightened to `0700`; ledger and proposal files use `0600`.
- Existing symlink components are rejected before local reads or writes.
- Ledger IDs use reversible base64url filenames and reject malformed Unicode.
- New ledger publication is atomic, no-overwrite, and directory-synced.
- Secret-looking content is rejected before durable writes, authority writes, and source ingestion.
- Backend failure text is redacted before it reaches ledger metadata, audit events, or tool responses.
- Audit events contain IDs and statuses, never raw memory bodies.
- Knowledge is not promoted automatically.
- Archive and hard deletion mutate the live authority first, then update the ledger.
- Hard deletion and manual reconciliation require explicit confirmation and exact IDs/refs.
- Scheduled reconciliation applies deterministic guardrails before optional model review, fails closed on invalid/unavailable model output, and records rejected suggestions without raw memory content. Reviewer settings are isolated in the gitignored `.env.reconcile` file.
- Mem0 and Graphiti are domain authorities; failed authority mutations leave failed ledger operations instead of silently claiming success.

The workspace contains private data and should not be placed in a shared or publicly synchronized directory without an explicit security review.
