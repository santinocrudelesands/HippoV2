# Persistent Filesystem / NFS Storage

## Current decision

HippoV2 currently uses persistent filesystem/NFS storage in strict single-writer mode.

```text
HIPPO_MEMORY_HOME=/persistent/path/hippo-memory
```

This mode is non-production until storage validation passes on the exact target path and restart/recovery behavior is tested.

## What lives here

The workspace stores:

- Markdown operation ledger entries;
- Wiki/source-backed documents;
- proposal inbox files;
- audit logs;
- backend reference metadata;
- tombstones and failed operation records.

Mem0 and Graphiti remain the live domain authorities. The filesystem workspace is the operation ledger, provenance record, and recovery backup.

## Single-writer rule

Only one HippoV2 writer process may use a given `HIPPO_MEMORY_HOME` at a time. Do not point multiple replicas, dev servers, or CI jobs at the same writable workspace.

Use separate paths for separate purposes:

```text
/srv/memory/hippo-memory-dev
/srv/memory/hippo-memory-staging
/srv/memory/hippo-memory-prod
/srv/memory/hippo-memory-validation
```

HippoV2 acquires a `.writer-lock` directory at runtime for MCP and LangGraph entry points. Deployment orchestration must still enforce one writer process per `HIPPO_MEMORY_HOME`; the runtime lock is a fail-closed guard, not a scaling policy.

## Validate storage

Run validation against the real persistent filesystem/NFS parent path:

```bash
cd /opt/hippo/HippoV2
npm run verify:storage -- --target /srv/memory/hippo-memory-validation
```

The verifier creates a disposable `.storage-validation-*` subdirectory under the target, runs checks, and removes it unless `--keep` is provided.

To keep the validation workspace for inspection:

```bash
npm run verify:storage -- --target /srv/memory/hippo-memory-validation --keep
```

## Checks performed

The verifier checks:

- private workspace directory creation (`0700`);
- private ledger file writes (`0600`);
- symlink rejection for workspace paths;
- exclusive create / no-overwrite behavior;
- atomic write + rename + directory sync;
- read-after-write;
- atomic ledger update;
- delete + read-miss behavior;
- atomic lock-directory creation for single-writer enforcement.

## Checks still required manually

Before production, also validate:

1. Data persists after Hippo process restart.
2. Data persists after container/VM restart.
3. Data persists after NFS/server restart.
4. Backup and restore reproduce ledger/wiki data.
5. Only one writer can be started by deployment orchestration.
6. Latency is acceptable under representative write/read load.

## Production gate

Do not call this storage production-ready until:

```text
verify:storage passes on the target path
+ restart persistence is proven
+ backup/restore is proven
+ single-writer deployment policy is enforced
```
