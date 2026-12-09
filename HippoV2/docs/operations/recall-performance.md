# Recall Performance and Index Decision

Hippo keeps lexical recall local, deterministic, and dependency-light. Semantic indexing remains optional and disabled until measurements show a concrete need.

## Safe instrumentation

Ledger fallback search accepts an opt-in debug timing callback. It emits only:

- stage name (`lexical_search`);
- bounded duration in milliseconds;
- selected candidate count.

It never emits query text, memory text, paths, IDs, credentials, or remote error bodies. No callback means no timing event.

## Measurement protocol

Use representative, non-secret synthetic queries at corpus sizes of 100, 1,000, 10,000, and 50,000 records. Record warm and cold p50/p95 latency and manually label a fixed retrieval set for recall@10. Keep source and character budgets unchanged while comparing implementations.

## Decision thresholds

Introduce a persisted, rebuildable lexical index when either condition is repeatedly observed on supported deployment hardware:

- p95 lexical-search latency exceeds 250 ms at the expected steady-state corpus size; or
- full-directory parsing creates unacceptable I/O amplification during normal recall.

Evaluate an optional semantic index only when all conditions hold:

- lexical recall@10 is below 0.85 on the labeled set because relevant results do not share useful terms;
- deterministic ranking and metadata filtering cannot close the gap;
- p95 retrieval remains within the request budget after adding semantic candidates;
- operators approve the added storage, rebuild, and model lifecycle.

## Semantic-index constraints

If approved later, semantic indexing must be:

- disabled by default;
- local or deployment-private and rebuildable from ledger snapshots or live authority exports;
- free of recall-time public-network calls;
- bounded by source/character budgets;
- lower-confidence than live authority matches when semantic similarity is the only evidence;
- removable without affecting ledger records or live authorities.

No semantic index is implemented by this change because no measured threshold has been crossed.
