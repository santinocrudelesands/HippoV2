# Choose a Hippo implementation

| Decision | [Hippo](https://github.com/santinocrudelesands/Hippo) | [HippoV2](../README.md) |
| --- | --- | --- |
| Best fit | Keep an existing OpenCode HTTP router integration. | Start a new CLI or stdio MCP integration; recall evidence from documents. |
| Client connection | Streamable HTTP at `/mcp` | Local process over stdio, or one-shot CLI commands |
| Personal and project memories | A classifier and policy select Mem0, Graphiti, both or neither. | Mem0 owns personal facts; Graphiti owns project and temporal facts. A local Markdown ledger records writes and their outcomes. |
| Documents | No separate Wiki authority. | A local Wiki owns ingested documents and tracks source changes. |
| Data and services | Live routing uses configured model endpoints, hosted Mem0 and Graphiti with Neo4j. The routing demo uses fixtures. | The Wiki demo needs no service credentials after installation. Live Mem0 and Graphiti use configured services; the local ledger is a backup, not proof of a live write. |
| Status | Original source project; no published support window. | Current source implementation. Managed deployment is not a supported install path. |

File fixes in the repository for the implementation you ran. [Hippo](https://github.com/santinocrudelesands/Hippo) is the canonical source for the original router; do not patch a similarly named directory in an old V2 checkout.

## Move a client, not a database

1. Keep the original client config, server version and provider settings. Back up the data using each provider's own procedures. Protect these backups as you would the memories.
2. Build V2 separately. Start with the local Wiki demo. For a live trial, use a **new** `HIPPO_MEMORY_HOME` and separate disposable backend scopes or instances. Do not let two implementations write to production data during evaluation.
3. Register the built V2 process as a **stdio** MCP server under a separate client name. A V1 HTTP URL is not a V2 launch command. Compare tool schemas before porting prompts or automation.
4. Write and recall one synthetic fact per domain you intend to use. Check the authority, scope, backend references and evidence. Seeing an existing provider fact in V2 is not the same as importing its write history.
5. Switch the client only after checking real requirements. There is no automatic conversion from V1 state into a V2 operation ledger. Do not copy provider IDs into ledger files or replay old writes blindly.

**Rollback:** Disable the V2 client entry and restore the saved V1 client config. This changes which server receives future calls. It does not undo provider writes, recreate deleted data, or convert Wiki sources and ledger state into V1 memories. Keep V2 state until you have verified recovery.
