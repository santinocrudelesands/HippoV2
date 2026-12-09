# Hippo V2 Implementation Notes

Hippo V2 is a clean-slate implementation under `HippoV2/`. It does not import, copy, or depend on source code from the old Hippo application.

Current modules:

- `src/memory/workspace.ts`: secure workspace resolution and initialization.
- `src/memory/schema.ts`: ledger metadata contract with compatibility parsing for older canonical records.
- `src/memory/store.ts`: secure durable Markdown ledger storage.
- `src/memory/runtime.ts`: ledger-first remember and authority-routed recall.
- `src/memory/graph.ts`: LangGraph workflow entry points.
- `src/memory/proposals.ts`: inactive review inbox.
- `src/memory/wiki.ts` and `ingest.ts`: source-backed knowledge.
- `src/memory/search.ts`: deterministic lexical memory search.
- `src/memory/maintenance.ts`: deterministic reconciliation and safe forgetting.
- `src/memory/reconciliation-review.ts`: fail-closed deterministic plus optional Ollama review, configured by `.env.reconcile`.
- `src/reconcile-job.ts`: one-shot scheduled reconciliation entry point.
- `deploy/systemd/`: daily user service/timer templates.
- `src/memory/health.ts` and `audit.ts`: operations support.
- `src/server.ts`: fresh MCP tool surface.

Mem0 and Graphiti use fresh authority adapter contracts in `runtime.ts` plus live Streamable HTTP MCP adapters in `adapters.ts`. `HippoV2/.env` configures them with `HIPPO_MEM0_MCP_URL`, `HIPPO_MEM0_API_KEY`, and `HIPPO_GRAPHITI_MCP_URL`; tests use injected fakes. The scheduled reconciliation review model is deliberately separate in the gitignored `HippoV2/.env.reconcile`, created from `.env.reconcile.example`.

Commands:

```bash
npm test
npm run typecheck
npm run build
npm audit
```
