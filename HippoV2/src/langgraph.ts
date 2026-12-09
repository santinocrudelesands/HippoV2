import { buildForgetGraph, buildRecallGraph, buildReconciliationGraph, buildReconciliationJobGraph, buildRememberGraph, buildReviewGraph } from './memory/graph.js';
import { MemoryMaintenance } from './memory/maintenance.js';
import { createHippoMemoryRuntime } from './server.js';
import { acquireMemoryWorkspaceWriterLock } from './memory/workspace.js';

/**
 * LangGraph Agent Server / LangSmith Studio entry point.
 *
 * These exports must remain compiled StateGraphs. `langgraph.json` references
 * them directly, allowing Studio to render the same workflows used by the MCP
 * server without starting its stdio transport.
 */
const runtime = createHippoMemoryRuntime();
acquireMemoryWorkspaceWriterLock(runtime.workspace);
const maintenance = new MemoryMaintenance(
  runtime.memories,
  runtime.backendAdapters(),
  () => new Date().toISOString(),
  runtime.audit
);

export const hippoRemember = buildRememberGraph(runtime);
export const hippoRecall = buildRecallGraph(runtime);
export const hippoReview = buildReviewGraph(runtime);
export const hippoReconcile = buildReconciliationGraph(maintenance);
export const hippoReconcileJob = buildReconciliationJobGraph(maintenance);
export const hippoForget = buildForgetGraph(maintenance);
