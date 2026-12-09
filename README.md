# HippoV2

HippoV2 gives your assistant memory it can trace back to a source. Start with a document: teach Hippo a project fact, ask for it, and see which runbook supplied it.

This is the current source implementation. Choose it for a new CLI or stdio MCP setup. Keeping an existing OpenCode HTTP integration? See the [original Hippo router](https://github.com/santinocrudelesands/Hippo).

## Try it: ask a runbook

With Node.js 22 and npm, start at the **Git repository root**. The app is one directory down:

```bash
cd HippoV2
npm ci
npm run build
npm run demo:wiki
```

The demo uses the built CLI to ingest and recall a fictional document. It checks what happens when the file stays the same and when a fact changes. This is a **real local Wiki operation** in a temporary workspace, not a simulated provider write. You don't need API keys, Docker, Ollama or OpenCode. It does not test Mem0 or Graphiti. [Watch the captioned replay](docs/media/wiki.gif) · [Read the verified run](HippoV2/examples/wiki-first/transcript.txt) and [synthetic runbook](HippoV2/examples/wiki-first/field-guide.md).

## How memory works

```text
Personal or project memory → pending ledger entry → Mem0 or Graphiti
                                                   ├─ success → mark completed
                                                   └─ error   → mark failed
Document → local Wiki → recall with source evidence
```

Each kind of memory has a source of truth: Mem0 for personal facts, Graphiti for project facts, and the Wiki for documents. The local Markdown ledger records write outcomes. A ledger entry alone does not mean the live service stored a fact. If you opt in to ledger fallback on recall, treat the backup as potentially stale.

## Choose your next step

- **Stay local.** From the app directory, run `node dist/index.js cli tools`. The [CLI quickstart](HippoV2/docs/development/cli-quickstart.md) also shows how to launch a stdio MCP server. No global npm install is needed.
- **Use live memory.** Follow the [live-authority walkthrough](HippoV2/docs/development/cli-quickstart.md#verify-a-live-authority-opt-in) with disposable data. Configured providers receive memory content. Model and hosted service calls may cost money.
- **Set up Linux and OpenCode.** The optional [setup guide](HippoV2/docs/operations/linux-opencode-setup.md) changes user configuration and starts containers. The local Graphiti stack needs Ollama models. Neither the installer nor its dependencies are needed for the Wiki demo.

Managed deployment is [not yet supported](HippoV2/docs/operations/langsmith-deployment.md). For migration and rollback limits, see [choosing between versions](docs/choosing-and-migrating.md).

[App guide](HippoV2/README.md) · [MCP tools](HippoV2/docs/reference/mcp-tools.md) · [Privacy](HippoV2/docs/operations/security-and-privacy.md) · [Troubleshooting](HippoV2/docs/development/cli-quickstart.md#troubleshooting)

[Contributing](CONTRIBUTING.md) · [Private security reporting](SECURITY.md) · [Changelog](CHANGELOG.md) · [License](LICENSE)

## Licensing

The original Hippo code and project artwork are under the root [MIT license](LICENSE). The bundled Graphiti MCP service is third-party Apache-2.0 code with local modifications; see its [license](HippoV2/provider/graphiti/mcp_server/LICENSE) and [provenance](HippoV2/provider/INVENTORY.md). These licenses apply to their respective files.
