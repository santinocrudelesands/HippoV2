---
name: hippo-v2
description: Use this skill whenever working on HippoV2, the clean-slate domain-authoritative memory MCP server under Hippo-Project/HippoV2. Trigger for tasks involving Hippo memory, remember/recall/review/amnesia/reconciliation/ingest/health MCP tools, Mem0 or Graphiti authority routing, the Markdown operation ledger, Wiki knowledge ingestion, deterministic temporal recall, LangGraph Studio workflows, OpenCode MCP setup, persistent/NFS memory storage, or HippoV2 tests/docs. Use proactively for debugging, feature work, deployment/setup, safety reviews, and documentation updates in this project.
---

# HippoV2 Project Skill

HippoV2 is a clean-slate, domain-authoritative memory MCP server. Treat it as its own project under `HippoV2/`; do not import assumptions or source code from the legacy Hippo application.

## First principles

- Mem0 is authoritative for personal preferences and profile facts.
- Graphiti is authoritative for project, entity, relationship, procedure, architecture, and temporal facts.
- Wiki Markdown is authoritative for ingested source-backed documents and reference material.
- The local Markdown memory collection is a durable operation ledger and recovery backup, not the universal live truth store.
- `remember` is ledger-first: write pending operation, call the routed live authority, then record completed or failed outcome with backend refs.
- `recall` searches live authorities first. Ledger fallback is opt-in via `include_ledger_fallback: true` and must be treated as stale backup content.
- Knowledge ingestion never creates active memory automatically.
- Secret-looking content is rejected before ledger writes, authority writes, or source ingestion.
- Archive, hard-delete, proposal review, and reconciliation mutations require explicit confirmation and exact IDs/refs.
- Time decay changes ranking only; it never deletes data.

When changing behavior, preserve these invariants unless the user explicitly asks to redesign HippoV2's architecture.

## Project map

Read the smallest relevant set first:

- `README.md`: project contract, runtime commands, domain authorities, LangGraph exports.
- `docs/reference/mcp-tools.md`: MCP tool surface and recall packet semantics.
- `docs/concepts/architecture.md`: authority/ledger architecture.
- `docs/concepts/memory-routing.md`: routing rules for Mem0, Graphiti, ledger, and Wiki.
- `docs/concepts/memory-lifecycle.md`: remember, review, recall, deletion, and reconciliation lifecycle.
- `docs/concepts/deterministic-temporal-retrieval.md`: Graphiti/Wiki/final recall ranking policy.
- `docs/concepts/wiki-knowledge-layer.md`: Wiki ingestion rules.
- `docs/operations/security-and-privacy.md`: local storage and safety boundaries.
- `docs/operations/persistent-filesystem-storage.md`: NFS/persistent storage and single-writer rules.
- `docs/operations/linux-opencode-setup.md`: supported OpenCode setup path.
- `docs/operations/reconciliation-job.md`: scheduled reconciliation job and reviewer safety.
- `docs/development/implementation-notes.md`: module map.
- `docs/development/langgraph-studio.md`: Studio graph usage.

Core implementation files:

- `src/server.ts`: MCP tool registration and shared production runtime.
- `src/cli.ts`: interactive and one-shot CLI facade over the MCP tools.
- `src/langgraph.ts`: exported LangGraph workflows.
- `src/memory/runtime.ts`: ledger-first remember, authority-routed recall, recall packets.
- `src/memory/defaults.ts`: deterministic classifier and safe memory policy.
- `src/memory/adapters.ts`: Mem0 and Graphiti Streamable HTTP MCP adapters and `.env` loading.
- `src/memory/store.ts`: secure Markdown operation ledger.
- `src/memory/workspace.ts`: secure workspace layout and single-writer lock.
- `src/memory/wiki.ts` and `src/memory/ingest.ts`: source-backed Wiki knowledge.
- `src/memory/maintenance.ts`: amnesia and reconciliation mechanics.
- `src/memory/reconciliation-review.ts`: deterministic plus optional Ollama reconciliation review.
- `src/reconcile-job.ts`: scheduled reconciliation entry point.
- `src/setup-linux.ts`: OpenCode/Linux setup flow.

## Tool semantics

HippoV2 exposes these MCP tools from `src/server.ts`:

- `remember`: classify, policy-check, journal a pending ledger operation, then write to Mem0 or Graphiti.
- `recall`: query live Mem0/Graphiti plus optional Wiki context; search ledger only when fallback is explicitly requested.
- `classify_memory`: classify and apply safety policy without mutation.
- `propose_memories`: create inactive review proposals.
- `review`: approve, reject, archive, supersede, or merge a proposal; mutation requires `confirmed: true`.
- `ingest`: ingest a local `.md`, `.markdown`, or `.txt` file into Wiki knowledge.
- `amnesia_preview`: preview Hippo-managed ledger entries and exact backend refs for a topic.
- `amnesia_apply`: archive or hard-delete a specific Hippo-managed memory; requires confirmation.
- `reconcile_preview`: read-only consistency plan for backend projections.
- `reconcile_apply`: apply exact allowed projection repairs; requires confirmation.
- `health`: check ledger, Wiki, local indexes, classifier, and configured authority probes.

The scheduled `hippo_reconcile_job` is a LangGraph workflow, not an MCP tool. It runs preview, safety/model review, approved apply, and final report.

## Development workflow

Before editing, identify which invariant and domain authority the change touches. Prefer small changes in the existing module that owns the behavior.

Use these commands from the HippoV2 root:

```bash
npm test
npm run typecheck
npm run build
```

Use `npm audit` when evaluating dependency or supply-chain risk. Use `npm run verify:storage -- --target <path>` when touching persistent/NFS storage behavior.

For local smoke checks after build, prefer one-shot CLI commands. `npm start` launches the stdio MCP server and is normally for an MCP client, not an inline verification command.

```bash
npm run start:cli -- health
npm run start:cli -- remember "I prefer concise project updates."
npm run start:cli -- recall "concise project updates"
```

After linking or installing the built package, equivalent `hippo health`, `hippo remember ...`, and `hippo recall ...` commands should behave the same way.

The CLI uses the same registered MCP tools via an in-memory transport, so CLI behavior should stay aligned with MCP behavior.

## Configuration

HippoV2 reads `.env` from the process working directory when started from the repository root; process environment variables take precedence.

Important variables:

- `HIPPO_MEMORY_HOME`: memory workspace path; defaults to `.hippo-memory` under the process working directory.
- `HIPPO_MEM0_API_KEY`: enables Mem0 Cloud authority.
- `HIPPO_MEM0_MCP_URL`: Mem0 MCP endpoint; default documented as `https://mcp.mem0.ai/mcp`.
- `HIPPO_GRAPHITI_MCP_URL`: Graphiti authority endpoint; local setup uses `http://localhost:8000/mcp`.
- `HIPPO_WIKI_TIME_DECAY_POLICY_PATH`: override Wiki ranking policy.
- `HIPPO_RECALL_RANKING_POLICY_PATH`: override final recall fusion policy.
- `GRAPHITI_TIME_DECAY_POLICY_PATH`: used by the separate Graphiti service.
- `HIPPO_RECONCILE_REVIEW_*`: scheduled reconciliation reviewer settings in `.env.reconcile`, not `.env`.

Do not write secrets into checked-in docs, examples, test fixtures, or skill files. Use committed `.env.example` files only as safe references.

## Safety rules

- Never claim a failed authority write as successful live memory. Failed writes are durable failed ledger operations.
- Never treat ledger fallback as fresh truth. Label it stale and prefer live authority results.
- Never manufacture scope/project metadata for external authority results from the caller's query constraints.
- Never auto-promote Wiki/source material into active memory.
- Never make archive/delete/reconciliation actions without explicit confirmation and exact Hippo-managed IDs or refs.
- Never broaden the Linux setup command into installing packages, using `sudo`, granting Docker permissions, downloading models, or authenticating OpenCode.
- Never point multiple writers at the same `HIPPO_MEMORY_HOME`. The `.writer-lock` is a fail-closed guard, not a scaling strategy.
- Never routinely delete Docker volumes or persistent storage while troubleshooting Graphiti. Stop services without deleting data unless the user explicitly approves destructive cleanup.

## Recall and ranking rules

Current recall applies deterministic applicability, decay/freshness, lifecycle filtering, final fusion weights, and stable tie-breakers. Historical recall preserves invalidated, archived, stale, and superseded content for audit.

When tuning ranking:

- Change one versioned policy file at a time.
- Increment `policy_version`.
- Add or update fixed-clock tests.
- Compare rank changes on a stable benchmark or fixture.
- Do not auto-tune weights with an LLM.
- Preserve score explanations so behavior remains reproducible.

## Storage and deployment

HippoV2 currently supports persistent filesystem/NFS storage only in strict single-writer mode. Treat production readiness as gated by:

```text
verify:storage passes on the exact target path
+ restart persistence is proven
+ backup/restore is proven
+ single-writer deployment policy is enforced
```

For Linux OpenCode setup, the supported path is:

```bash
npm ci
npm run build
npm run setup:linux -- check
npm run setup:linux -- opencode
```

The setup creates private XDG-scoped directories, preserves unrelated OpenCode config, adds `mcp.hippo`, starts loopback-only Graphiti + Neo4j, and verifies the MCP connection. It must not copy provider credentials into OpenCode config.

## Reconciliation

Manual reconciliation uses:

- `reconcile_preview` for read-only issues.
- `reconcile_apply` for confirmed, exact repairs.

Scheduled reconciliation uses `npm run reconcile:job` or the user-level systemd timer under `deploy/systemd/`. The reviewer runs deterministic guardrails before optional Ollama review. It rejects `uncheckable`, `orphan`, unsupported, ambiguous, and destructive suggestions. Invalid, unavailable, or timed-out model output fails closed.

Do not let model review override deterministic safety checks.

## Testing guidance

Tests use injected fake adapters where possible. Prefer tests that assert durable state transitions and tool-level behavior, not only implementation details.

Useful coverage patterns:

- Remember writes pending ledger before authority completion.
- Authority failures produce failed ledger operations with redacted error text.
- Recall prefers live authority data over duplicate stale ledger fallback.
- Scoped external results fail closed unless backend-provided metadata matches.
- Wiki ingestion rejects symlinks, unsupported extensions, oversized files, and secret-looking content.
- Archive/delete mutates live authority refs before ledger state changes.
- Reconciliation preserves valid refs and replaces only known-missing refs.
- Current/historical recall modes differ only by deterministic temporal/lifecycle policy, not deletion.
- Policy loaders reject unknown or invalid ranking config.

## Documentation updates

When changing behavior, update the nearest docs in the same commit or patch:

- MCP tool input/output changes: `docs/reference/mcp-tools.md`.
- Architecture/routing/lifecycle changes: `docs/concepts/` and ADRs if the decision changes.
- Setup/deployment/storage changes: `docs/operations/`.
- LangGraph export or Studio behavior: `docs/development/langgraph-studio.md` and `README.md`.
- Module ownership or verification command changes: `docs/development/implementation-notes.md` and `docs/development/status.md`.

Keep docs honest about what is built, deferred, and unsafe for production.

## Response style for HippoV2 work

When reporting results, name the affected authority or layer: Mem0, Graphiti, Wiki, ledger, recall ranking, reconciliation, storage, setup, or LangGraph. Call out whether a change affects live truth, backup/provenance, or operator tooling. If verification could not run because a live authority, Docker, Ollama, or NFS path is unavailable, say exactly what was not verified.
