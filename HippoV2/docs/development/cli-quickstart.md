# Hippo V2 CLI Quickstart

Hippo V2 supports both a normal CLI and the original stdio MCP server. Both modes use the same registered MCP tools under the hood, so CLI behavior stays aligned with MCP behavior.

## 1. Install and verify

From the repository root:

```bash
npm install
npm test
npm run typecheck
npm run build
```

Node.js 22 is the supported runtime target.

## 2. Configure local runtime

Create private runtime and reconciliation-review files from their committed templates:

```bash
cp .env.example .env
cp .env.reconcile.example .env.reconcile
```

`.env` holds workspace, authority, and LangSmith settings. `.env.reconcile` is a separate gitignored file for the optional Ollama review model, endpoint, mode, and timeout; edit `HIPPO_RECONCILE_REVIEW_MODEL` there when testing another installed chat/instruct model.

Minimum useful settings:

```bash
HIPPO_MEMORY_HOME=.hippo-memory
HIPPO_MEM0_MCP_URL=https://mcp.mem0.ai/mcp
HIPPO_MEM0_API_KEY=
HIPPO_GRAPHITI_MCP_URL=http://localhost:8000/mcp
```

Rules of thumb:

- Personal/profile memories route to Mem0, so set `HIPPO_MEM0_API_KEY` before expecting personal `remember` writes to complete.
- Project/temporal memories route to Graphiti, so start the local Graphiti MCP service before expecting project `remember` writes to complete.
- If an authority is missing, Hippo journals the operation as failed instead of claiming the local ledger is live truth.
- Set `HIPPO_MEMORY_HOME` to an absolute path if you want the ledger outside the repo.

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

One-shot CLI commands work too:

```bash
hippo cli health
hippo cli remember I prefer concise project updates.
hippo cli recall concise project updates
hippo cli ingest docs/development/cli-quickstart.md
hippo cli wiki lint
hippo cli wiki index
hippo cli wiki index --rebuild --confirmed
hippo cli tool recall '{"query":"concise updates","include_ledger_fallback":true}'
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

Suggested first calls:

```json
{}
```

for `health`, then:

```json
{
  "content": "I prefer concise project updates.",
  "scope": "global",
  "source_refs": ["explicit:user"]
}
```

for `remember`, and:

```json
{
  "query": "concise project updates",
  "include_knowledge": true,
  "include_ledger_fallback": true
}
```

for `recall`.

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
