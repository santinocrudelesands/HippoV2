# Managed LangSmith Deployment

## Status

The managed deployment path is designed but intentionally not released yet. Hippo's operation ledger and audit journal are filesystem-backed, and a managed container filesystem is ephemeral. Production deployment is blocked until durable filesystem or object-backed ledger storage is approved and restart persistence is proven.

Preferred runtime: managed LangSmith Deployment. Local `langgraphjs dev` remains a development/Studio path only.

## Persistent ledger storage decision gate

Required properties:

1. Operation ledger, backend references, tombstones, and audit data survive container replacement and rollback.
2. Atomic create/update semantics remain equivalent to the current local store.
3. Access is private, least-privilege, encrypted in transit, and backed up.
4. Recovery is tested, not only documented.
5. The managed deployment can reach the storage endpoint without exposing it publicly.

A single-node MinIO instance backed by the NFS share is a candidate, not an approved production choice. Before selection, validate:

- MinIO data and metadata durability on the exact NFS implementation;
- exclusive-writer/concurrency behavior and failure recovery;
- TLS, service-account policy, credential rotation, and network allowlisting;
- snapshots/backups plus a successful restore drill;
- reachability from a non-production LangSmith Deployment;
- persistence across MinIO, NFS, and deployment restarts.

Do not deploy Hippo with `HIPPO_MEMORY_HOME` pointing only at the managed container filesystem.

## Environment contract

Non-secret variables:

- `HIPPO_MEMORY_HOME`: mounted durable ledger/wiki workspace path; not an ephemeral path.
- `HIPPO_MEM0_MCP_URL`: Mem0 MCP endpoint when Mem0 is the personal-memory authority.
- `HIPPO_GRAPHITI_MCP_URL`: Graphiti MCP endpoint reachable from the deployment when Graphiti is the project-memory authority.
- `LANGSMITH_TRACING`: tracing switch.
- `LANGSMITH_ENDPOINT`: LangSmith API endpoint.
- `LANGSMITH_PROJECT`: trace project name.
- `HIPPO_RECONCILE_REVIEW_MODE`, `HIPPO_RECONCILE_REVIEW_MODEL`, `HIPPO_RECONCILE_REVIEW_ENDPOINT`, and `HIPPO_RECONCILE_REVIEW_TIMEOUT_MS`: optional reviewed-reconciliation settings. Local development keeps these in the separate `.env.reconcile`; managed deployments should provide them as normal deployment variables.

Secrets provisioned in the deployment secret manager, never committed or copied into docs:

- `LANGSMITH_API_KEY`
- `HIPPO_MEM0_API_KEY`
- future object-store credentials, if an object-backed ledger store is approved.

The committed `.env.example` lists names only. The live `.env` must never be read into verification output.

## Export contract

`langgraph.json` targets Node 22 and exports:

- `hippo_remember`
- `hippo_recall`
- `hippo_review`
- `hippo_reconcile`
- `hippo_reconcile_job`
- `hippo_forget`

Manual mutation graphs require `request.confirmed: true` in graph input. Confirmation is enforced by graph state, not assumed from a UI. The scheduled `hippo_reconcile_job` has its own explicit `request.apply` switch and still passes only guardrail/model-approved issues to the confirmation-gated maintenance apply implementation.

## Non-production release checklist

Do not promote until every item passes in an isolated environment:

1. Build and typecheck under Node 22.
2. Agent Server `/ok` and `/info` are healthy.
3. All six graph/assistant exports are discoverable and their input schemas load.
4. A read-only recall returns live authority provenance and bounded output.
5. A safe test memory remains available from its authority after deployment restart and storage-service restart.
6. A forced authority-write failure leaves a failed ledger operation and does not claim live memory success.
7. Review, reconciliation, and forgetting reject `confirmed: false`.
8. Audit events are visible and contain IDs/status only, never raw secret-looking content.
9. Backup restoration reproduces ledger records and permits authority objects to be rebuilt or reconciled.
10. Rollback does not lose records written by the prior version.

## Current blocker

No managed deployment was performed as part of this repository change because no approved persistent ledger endpoint, deployment credentials, non-production LangSmith target, or reachable authority endpoints were supplied. The near-term storage direction is persistent filesystem/NFS in strict single-writer mode; see `docs/operations/persistent-filesystem-storage.md`. Claiming deployment success without those prerequisites would be unsafe and false.
