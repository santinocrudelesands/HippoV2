# Release notes

## Unreleased — source preview

The stdio MCP server and CLI include a local document Wiki. The demo ingests and recalls a fictional runbook with source evidence. To reproduce it with Node.js 22 and npm, use the [contributor commands](CONTRIBUTING.md). No API keys or Docker are required for this demo.

The demo does not verify live Mem0 or Graphiti compatibility. The Graphiti Compose build now uses tracked provider source, but a live container build and backend write/read-back have not been verified here. Do not assume the V1 HTTP and V2 stdio transports or persisted data are interchangeable. For rollback, retain the previous checkout, client config and a matching backup of your data; switching commits does not undo remote writes. See [choosing and migrating](docs/choosing-and-migrating.md).
