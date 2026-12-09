# Deterministic temporal retrieval

HippoV2 uses deterministic temporal policy for Graphiti facts and Wiki documents. Time decay changes ranking only; it never deletes data. Use `temporal_mode: "historical"` to retrieve invalidated, archived, stale, or superseded material without current-state exclusion/decay.

## Graphiti

Configuration: `provider/graphiti/mcp_server/config/time_decay_policy.json` (override with `GRAPHITI_TIME_DECAY_POLICY_PATH`). The strict loader rejects unknown keys, missing memory types, non-finite values, invalid floors, and invalid over-fetch settings.

For a fact:

```
anchor = decay_anchor_at ?? created_at
age_days = max(0, now - anchor)
effective_age = max(0, age_days - plateau_days)
strength = strength_days
raw_retention = exp(-effective_age / strength)
retention = floor + (1 - floor) * raw_retention
final_score = graphiti_relevance * retention
```

`decay_anchor_at` is set from the explicit episode/reference clock at ingestion. LLM-extracted `valid_at` and `invalid_at` control applicability only and never control decay age. Current-mode candidates are over-fetched, filtered for applicability, scored, sorted by `final_score`, then truncated. Historical mode preserves Graphiti relevance order and sets retention to 1.

The shared decay variables mean:

- `age_days`: days elapsed since the chosen anchor timestamp.
- `plateau_days`: grace period where the item stays fully fresh.
- `effective_age`: age after the plateau; this is the only age that decays.
- `strength_days`: decay speed; smaller values fade faster, larger values fade slower.
- `raw_retention`/`raw_freshness`: pure exponential value before the floor is applied.
- `floor`: minimum retention/freshness the item can approach from age alone.
- `retention`/`freshness`: final time-based multiplier used by ranking.

Retrieval counts, use counts, and legacy successful-use metadata do not affect the anchor, strength, or final score. Hippo exposes no recall-source reinforcement operation.

## Wiki

Configuration: `config/wiki_time_decay_policy.json` (override with `HIPPO_WIKI_TIME_DECAY_POLICY_PATH`). Wiki retrieval frequency does not affect freshness.

Ingestion stores SHA-256 `source_hash`, `ingested_at`, `last_verified_at`, and a source update time whose provenance is explicit metadata or filesystem `mtime`. An LLM never infers these timestamps. Optional `valid_from`, `valid_to`, and `review_after` must be explicit metadata; absent values remain unset.

```
effective_age = max(0, age_days - kind.plateau_days)
raw_freshness = exp(-effective_age / kind.strength_days)
freshness = floor + (1 - floor) * raw_freshness
wiki_score = lexical_score * freshness * overdue_review_factor
```

Current mode excludes non-current or out-of-validity pages. Historical mode retains them. Ties are resolved by score, verification time, source hash, then stable page ID.

Recall accepts separate `max_knowledge_sources` and `max_knowledge_characters` budgets and returns score components, policy version, source hash, timestamps, mode, and selection explanation.

## Final recall fusion

Configuration: `config/recall_ranking_policy.json` (override with `HIPPO_RECALL_RANKING_POLICY_PATH`). Every lexical, scope, project, authority, and backend temporal weight is external, versioned, and startup-validated. Raising `backend_temporal_score` gives provider temporal order more influence; raising lexical/scope/project weights gives those deterministic signals more influence. No LLM chooses a weight or tie-breaker.

## Tuning

Change one versioned policy file at a time, increment `policy_version`, run fixed-clock unit/integration tests, compare rank changes on a checked-in benchmark, and review before rollout. Never auto-tune with an LLM. Score explanations identify the active policy version so behavior can be reproduced.
