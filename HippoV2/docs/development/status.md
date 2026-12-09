# Hippo V2 Build Status

This is a fresh rebuild. No source code is imported from the old Hippo application. Mem0 and Graphiti are live domain authorities behind fresh adapter interfaces; the local Markdown collection is an operation ledger and recovery backup.

```text
Secure Markdown operation ledger       Built
Ledger metadata schema                 Built
Local workspace structure              Built
Ledger-first remember                  Built
Authority-routed recall                Built
Deterministic temporal recall policies Built; Graphiti, Wiki, and final fusion policies are versioned
Current/historical recall modes        Built
Proposal/review workflow               Built
Knowledge Wiki and ingestion           Built
Opt-in ledger fallback search          Built
LangGraph orchestration                Built
LangGraph Studio visualization         Built; see `docs/development/langgraph-studio.md`
Mem0/Graphiti authority adapters       Built; env-configured MCP adapters
Full recall packet                     Built
Audit, health, reconciliation, forget  Built
Reviewed reconciliation LangGraph job    Built; daily user timer, deterministic + optional Ollama review
Separate reviewer model environment      Built; `.env.reconcile` from committed safe template
Persisted/semantic local index         Deferred by plan until measurements justify it
```

Verification commands run from `HippoV2/`:

```bash
npm test
npm run typecheck
npm run build
npm audit
```
