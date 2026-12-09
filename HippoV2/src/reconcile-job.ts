import { buildReconciliationJobGraph } from './memory/graph.js';
import { MemoryMaintenance } from './memory/maintenance.js';
import { createHippoMemoryRuntime } from './server.js';
import { acquireMemoryWorkspaceWriterLock } from './memory/workspace.js';

async function main(): Promise<void> {
  const runtime = createHippoMemoryRuntime();
  acquireMemoryWorkspaceWriterLock(runtime.workspace);
  const maintenance = new MemoryMaintenance(
    runtime.memories,
    runtime.backendAdapters(),
    () => new Date().toISOString(),
    runtime.audit
  );
  const graph = buildReconciliationJobGraph(maintenance);
  const state = await graph.invoke({ request: { apply: true }, issues: [], review: undefined, result: undefined });
  process.stdout.write(`${JSON.stringify(state.result ?? state, null, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(`Hippo reconciliation job failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
