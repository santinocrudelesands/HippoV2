# Memory Lifecycle

Hippo turns candidate text into durable memory through classification, deterministic policy, backend writes, and recall-time inclusion.

```text
candidate content
  -> memory classifier
  -> deterministic policy
  -> backend write, skip, or confirmation
  -> backend indexing
  -> recall search
  -> recall intent classifier
  -> compact memory brief

topic deletion request
  -> amnesia preview
  -> exact candidate selection
  -> amnesia apply with confirm=true
```

## 1. Candidate Content

Callers provide a candidate memory through `remember` or inspect it through `classify_memory`.

Good candidates are concise, durable, and already verified. Bad candidates include secrets, raw logs, unverified guesses, and short-lived context.

## 2. Classification

The memory classifier returns a structured decision with:

- storage decision;
- target backend;
- memory type;
- canonical memory;
- scope;
- entities;
- sensitivity;
- conflict information;
- dedupe key;
- reason.

## 3. Deterministic Policy

Hippo then applies code-level policy. This policy can override the classifier.

Examples:

- Secrets are skipped.
- Temporary context is skipped.
- Preferences are forced to Mem0 unless routed to both.
- Project facts are forced to Graphiti unless routed to both.
- Conflicting memories require confirmation unless they clearly supersede existing memory.

## 4. Backend Write

Hippo writes canonical memory to the selected backend.

- Mem0 receives text plus metadata.
- Graphiti receives a text episode, group ID, reference time, and categorical `memory_type` metadata. It accepts `importance` for compatibility, but Hippo no longer uses numeric importance for Graphiti salience.

A successful `remember` response means Hippo accepted and routed the request. If a backend indexes asynchronously, verify persistence with recall or backend inspection before claiming exact storage completion.

## 5. Recall Search

Hippo starts Mem0 search, Graphiti fact search, and recall-intent classification in parallel.

Recall intent decides which already-started backend results should be included in the final memory brief. It does not decide which backend searches start.

## 6. Memory Brief

Hippo interleaves included results, deduplicates similar text, and returns a compact `memory_brief` plus `sources`, `route`, and `backend_errors`.

Empty recall can mean no relevant memory, backend outage, indexing delay, or query mismatch. Check `backend_errors` and MCP `health` before treating empty recall as authoritative.

Graphiti fact recall also updates read-time usage metadata on returned facts and exposes activation fields in debug/raw results: `retrieval_count`, `last_retrieved_at`, `retention`, `graphiti_relevance`, and `final_score`. These values help the consuming LLM interpret freshness and reinforcement. They are not a score threshold and do not reorder Graphiti's returned facts.

Normal Graphiti fact search uses `temporal_mode="current"`, which hard-excludes facts that are expired, invalid, not yet valid, or superseded. `temporal_mode="historical"` disables those hard gates and sets `retention` to `1.0` for intentional historical inspection.

## 7. Topic Forgetting

`amnesia` safely forgets memories related to a user-provided topic. It is separate from recall because it returns deletion candidates, not a memory brief.

The workflow is intentionally two-step:

```text
amnesia mode="preview"
  -> search Mem0 memories and Graphiti facts for the topic
  -> return exact candidate objects with IDs
  -> return Graphiti nodes as context only

amnesia mode="apply"
  -> require confirm=true
  -> require selected candidate objects from preview
  -> delete exact Mem0 memory, Graphiti fact, or Graphiti episode IDs
  -> report applied and failed deletions
```

Graphiti nodes are not deletion candidates. Ordinary topic cleanup should delete exact Mem0 memories or Graphiti fact edges; episode deletion should be used only when the selected candidate explicitly identifies an episode to remove.

## 8. Dream Maintenance

`dream_review` and `dream_apply` maintain stored memory after normal capture and recall.

The current workflow is intentionally two-step:

```text
dream_review
  -> collect Graphiti episodes from the selected time window
  -> classify actions by safety
  -> save a pending review
  -> return a human-readable plan

dream_apply
  -> require confirm=true
  -> load the saved review
  -> execute selected action IDs or apply-all-safe actions
  -> report applied, skipped, and failed actions
```

This shape is designed for a future automatic mode. Automatic dream runs should not need a different analyzer or executor; they should select only actions marked `safety: "safe"` and `apply_all_eligible: true`.

The default review window is the last 24 hours. For Graphiti, dream uses episode `created_at` timestamps and keeps deletion targets in `episode_ids`. For Mem0, dream cleanup should eventually focus on compact snippet hygiene: duplicates, stale snippets, and misroutes. Mem0 is not included in the current time-window scan until Hippo has a reliable project-scoped list/export contract for hosted Mem0.
