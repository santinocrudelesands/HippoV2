# Hippo V2 CLI Quickstart

Hippo V2 supports both a normal CLI and the original stdio MCP server. Both modes use the same registered MCP tools under the hood, so CLI behavior stays aligned with MCP behavior.

## 1. Install and verify

Use Node.js 22. From the repository root, change into `HippoV2/` (where `package.json` lives). Run the remaining commands there:

```bash
npm ci
npm run build
npm run demo:wiki
```

The Wiki demo needs no runtime configuration. To run the development checks, use `npm run typecheck` and `npm test`.

## 2. Configure local runtime (optional)

Normal CLI and MCP sessions create a workspace at `.hippo-memory` in the working directory by default. Set `HIPPO_MEMORY_HOME` to use another private path. Hippo reads `.env` from the working directory; the process environment takes precedence. No `.env` is required to use Wiki.

Use `.env.example` as a reference, not as a required install step. Configure only the authorities you intend to contact. Keep tracing off (`LANGSMITH_TRACING=false`) unless you intend to send traces. Keep credentials in a private environment or a user-only, gitignored `.env`, not in commands or shared client config. `.env.reconcile` is only for the optional reconciliation reviewer.

Rules of thumb:

- Personal/profile memories route to Mem0, so set `HIPPO_MEM0_API_KEY` before expecting personal `remember` writes to complete.
- Project/temporal memories route to Graphiti, so start the local Graphiti MCP service before expecting project `remember` writes to complete.
- If an authority is missing, Hippo journals the operation as failed instead of claiming the local ledger is live truth.
- Set `HIPPO_MEMORY_HOME` to an absolute path if you want the ledger outside the repo.

### Verify a live authority (opt-in)

This check writes to a real backend. Use synthetic data and a disposable test account or service. A separate `HIPPO_MEMORY_HOME` isolates the local ledger, **not** the remote data. Do not point these commands at a production authority. Run only the branch you want to test:

1. Configure `HIPPO_MEM0_API_KEY` for a test Mem0 account, or set `HIPPO_GRAPHITI_MCP_URL` to your test Graphiti MCP endpoint. Start Graphiti first if testing it. Leave unrelated services unconfigured.
2. Run `node dist/index.js cli health`. Check the selected authority for errors; a writable ledger or a connected stdio client alone does not prove live storage works.
3. Write and recall a synthetic marker. For Mem0:

   ```bash
   node dist/index.js cli tool remember '{"content":"I prefer cobalt notebooks for the Hippo smoke test.","scope":"global","source_refs":["explicit:user"]}'
   node dist/index.js cli tool recall '{"query":"cobalt notebooks","authorities":["mem0"],"include_ledger_fallback":false}'
   ```

   For Graphiti:

   ```bash
   node dist/index.js cli tool remember '{"content":"Run npm test before pushing the cobalt demo project.","scope":"repo","project_id":"cobalt-demo","source_refs":["explicit:user"]}'
   node dist/index.js cli tool recall '{"query":"cobalt demo project","scope":"repo","project_id":"cobalt-demo","authorities":["graphiti"],"include_ledger_fallback":false}'
   ```

4. Check `remember` for `status: "stored"`. In `recall.sources`, look for the matching content, the selected `backend`, `freshness: "live"`, and a `backend_reference`. If the result is missing, inspect `backend_errors` and retry recall after indexing. Do not enable ledger fallback to make the check pass.

To check failure handling, keep the same disposable workspace but disable the test authority (remove its setting from both the environment and the working `.env`). Repeat `remember` with a different synthetic fact. For a routed authority write, expect `status: "stored_with_backend_errors"` and a backend error, not a completed live write. Repeat the earlier recall while the authority is disabled. Only by setting `include_ledger_fallback: true` can the earlier entry appear as `backend: "ledger"`, `freshness: "stale_backup"`; it is not proof of a live read.

The test entry persists unless removed. Use `amnesia_preview` to inspect the exact managed entry before any confirmed removal; see the [tool reference](../reference/mcp-tools.md). Removing a local workspace does not delete a remote memory.

## 3. Use CLI mode

For development, start the interactive CLI with:

```bash
npm run dev:cli
```

For the built package, use:

```bash
npm run build
npm run start:cli
```

After installing or linking the package, use:

```bash
hippo cli
```

When launched directly from a terminal with no arguments, `hippo` also opens CLI mode. When launched with non-TTY stdio by an MCP client, it falls back to MCP mode for compatibility. The legacy `hippo-v2` binary remains available as an alias.

Interactive commands:

```text
health
remember I prefer concise project updates.
recall concise project updates
ingest docs/development/cli-quickstart.md
classify This repo uses Node 22.
propose Maybe remember this later.
wiki source-status
wiki lint
wiki index
wiki changes
wiki next
tool recall {"query":"concise updates","include_ledger_fallback":true}
tools
help
exit
```

One-shot commands do not need an installed binary:

```bash
node dist/index.js cli health
node dist/index.js cli remember I prefer concise project updates.
node dist/index.js cli recall concise project updates
node dist/index.js cli ingest docs/development/cli-quickstart.md
node dist/index.js cli wiki lint
node dist/index.js cli wiki index
node dist/index.js cli wiki index --rebuild --confirmed
node dist/index.js cli tool recall '{"query":"concise updates","include_ledger_fallback":true}'
```

The shortcut forms also work from an installed binary:

```bash
hippo health
hippo remember I prefer concise project updates.
hippo recall concise project updates
```

## 4. Use MCP mode

For development, start the stdio MCP server with:

```bash
npm run dev
```

For the built package, use:

```bash
npm run build
npm start
```

After installing or linking the package, use either explicit MCP mode:

```bash
hippo mcp
```

or:

```bash
hippo stdio
```

## 5. Available MCP tools

The stdio server exposes these tools, and CLI mode calls the same surface internally:

- `remember`: classify, journal, and write memory to the routed authority.
- `recall`: query live authorities and Wiki documents; ledger fallback is opt-in.
- `classify_memory`: classify and apply safety policy without mutation.
- `propose_memories`: create an inactive proposal for review.
- `review`: approve, reject, archive, supersede, or merge a proposal.
- `ingest`: ingest a safe local Markdown/text file into the Wiki layer.
- `wiki_source_status`, `wiki_lint`, and `wiki_catalog`: inspect source freshness, structural health, and contents without mutation.
- `wiki_index_preview` and confirmation-gated `wiki_index_rebuild`: render or publish the derived human-readable index.
- `propose_wiki_page` and confirmation-gated `review_wiki_page`: review evidence-backed taxonomy drafts separately from memory proposals.
- `wiki_changes`, confirmation-gated `wiki_log_rebuild`, and `wiki_maintenance_next`: inspect lifecycle history and prioritized maintenance.
- `amnesia_preview`: preview matching managed memories and backend references.
- `amnesia_apply`: archive or hard-delete an exact managed memory with confirmation.
- `reconcile_preview`: produce a read-only backend consistency plan.
- `reconcile_apply`: apply an exact confirmed projection repair.
- The scheduled `hippo_reconcile_job` LangGraph workflow composes preview, safety/model review, approved apply, and final reporting; see `docs/operations/reconciliation-job.md`.
- `health`: check local storage and configured authorities.

See `docs/reference/mcp-tools.md` for schemas and behavior notes.

## 6. Inspect with MCP Inspector

Use the MCP Inspector when you want to call tools manually from a local UI:

```bash
npx @modelcontextprotocol/inspector npm run dev
```

Then open the URL printed by Inspector, connect to the server, and call `health` first.

For a non-writing next call, try `classify_memory` with `{"content":"I prefer concise project updates.","scope":"global"}`. To test real writes, use the [opt-in verification steps](#verify-a-live-authority-opt-in).

## 7. Configure a stdio MCP client

Any MCP client that supports stdio can launch Hippo V2 with this shape:

```json
{
  "mcpServers": {
    "hippo-v2": {
      "command": "npm",
      "args": ["run", "dev"],
      "cwd": "/absolute/path/to/HippoV2",
      "env": {
        "HIPPO_MEMORY_HOME": "/absolute/path/to/hippo-memory"
      }
    }
  }
}
```

For a built checkout, use:

```json
{
  "mcpServers": {
    "hippo-v2": {
      "command": "node",
      "args": ["/absolute/path/to/HippoV2/dist/index.js", "mcp"],
      "cwd": "/absolute/path/to/HippoV2"
    }
  }
}
```

Keep secrets in `.env` or the client's private environment settings. Do not commit API keys.

## 8. Optional Graphiti service

Project and temporal memories need the V2 Graphiti MCP service:

```bash
npm run setup:linux -- check
npm run setup:linux -- opencode
```

The Linux setup creates a private Graphiti environment, starts both Neo4j and Graphiti, and registers the built Hippo MCP server with OpenCode. The default MCP URL is `http://127.0.0.1:8000/mcp`; Neo4j is not published to a host port. See `docs/operations/linux-opencode-setup.md` for prerequisites, XDG paths, manual lifecycle commands, and least-privilege Docker guidance.

## 9. LangSmith Studio graph debugging

To inspect the LangGraph workflows without starting the stdio MCP server:

```bash
npm run langgraph:dev
```

Open the Studio URL printed by the command and select `hippo_remember`, `hippo_recall`, `hippo_review`, `hippo_reconcile`, `hippo_reconcile_job`, or `hippo_forget`. The reviewed job reads model settings from `.env.reconcile`.

## Troubleshooting

- `health` reports Mem0 disabled: set `HIPPO_MEM0_API_KEY` and restart Hippo.
- `health` reports Graphiti unavailable: start the Graphiti service and verify `HIPPO_GRAPHITI_MCP_URL`.
- `remember` returns failed authority writes: check the corresponding backend error; the pending/failed ledger entry is expected safety behavior.
- A second server or CLI refuses to start: Hippo enforces a single-writer lock for the memory workspace.
- Local recall misses known ledger content: set `include_ledger_fallback: true` when you explicitly accept stale backup data.
- Reconciliation model review fails or uses the wrong model: check `.env.reconcile`, confirm the model appears in `ollama list`, and manually run `npm run reconcile:job`; failures reject suggestions rather than applying them.
