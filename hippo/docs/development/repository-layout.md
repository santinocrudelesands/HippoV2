# Repository Layout

`Hippo-Project` has two top-level application directories:

- `hippo/`: the self-contained legacy stack, including its Node/TypeScript server, Graphiti source, Docker setup, assets, and documentation.
- `HippoV2/`: the independent clean-slate Markdown-first implementation.

Inside legacy `hippo/`, an optional `mem0/` checkout is ignored reference material and is not part of the committed Docker runtime.

Hippo does not import local code from `mem0/`. It talks to Mem0 over HTTP MCP using `MEM0_MCP_URL`, which defaults to `https://mcp.mem0.ai/mcp`.

## Repository Hygiene

The repo intentionally ignores:

- `mem0/`
- `.env` and other secret files
- `node_modules/`
- `dist/` and build outputs
- Python caches
- OS/editor noise

Graphiti is committed as normal source, not as a Git submodule. The nested `graphiti/.git` directory was removed before committing so clones of this repo contain the Graphiti files directly.
