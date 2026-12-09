import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildForgetGraph, buildRecallGraph, buildReconciliationGraph, buildRememberGraph, buildReviewGraph, LangGraphMemoryRuntime } from './graph.js';
import { MemoryMaintenance } from './maintenance.js';
import { MemoryRuntime } from './runtime.js';
import { resolveMemoryWorkspace } from './workspace.js';

test('LangGraph remember and recall workflows expose ledger-first domain-authority runtime', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-graph-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const events: string[] = [];
  const runtime = new MemoryRuntime({
    workspace,
    classifier: { classify: async (content) => ({ memory_type: 'procedure', confidence: 'strong', canonical_memory: content, title: 'Test command', target_backends: ['markdown', 'graphiti'], reason: 'Stable procedure.' }) },
    policy: { evaluate: async () => ({ decision: 'store', reasons: ['Safe.'] }) },
    adapters: { graphiti: {
      add: async () => { events.push('graphiti'); return { episode_ids: ['e1'], fact_ids: [] }; },
      search: async () => [{ id: 'e1', content: 'Run npm test from HippoV2.', scope: 'repo', project_id: 'hippo' }],
      delete: async () => undefined
    } },
    now: () => '2026-07-16T12:00:00.000Z',
    createId: (() => { let sequence = 0; return () => `mem_graph_${++sequence}`; })()
  });
  runtime.events.on('canonical_written', () => events.push('markdown'));
  const graph = new LangGraphMemoryRuntime(runtime);

  const remembered = await graph.remember({ content: 'Run npm test from HippoV2.', scope: 'repo', project_id: 'hippo', source_refs: ['explicit:user'] });
  const recalled = await graph.recall({ query: 'npm test', scope: 'repo', project_id: 'hippo' });

  assert.equal(remembered.status, 'stored');
  assert.deepEqual(events, ['markdown', 'graphiti']);
  assert.equal(recalled.sources[0]?.id, 'e1');
  assert.deepEqual(graph.rememberNodes, [
    'normalize_input',
    'classify_and_apply_policy',
    'write_ledger_pending',
    'complete_mem0_authority',
    'complete_graphiti_authority',
    'finalize_response'
  ]);
  assert.deepEqual(graph.recallNodes, [
    'normalize_query',
    'plan_recall',
    'search_ledger_backup',
    'search_mem0',
    'search_graphiti',
    'search_wiki',
    'merge_candidates',
    'rank_candidates',
    'apply_budget',
    'finalize_packet'
  ]);
  const recallTopology = await buildRecallGraph(runtime).getGraph();
  const recallEdges = new Set(recallTopology.edges.map((edge) => `${edge.source}->${edge.target}`));
  assert.ok(recallEdges.has('normalize_query->plan_recall'));
  assert.ok(recallEdges.has('plan_recall->search_ledger_backup'));
  assert.ok(recallEdges.has('plan_recall->search_mem0'));
  assert.ok(recallEdges.has('plan_recall->search_graphiti'));
  assert.ok(recallEdges.has('plan_recall->search_wiki'));
  assert.ok(recallEdges.has('merge_candidates->rank_candidates'));
  assert.ok(recallEdges.has('rank_candidates->apply_budget'));
  assert.ok(recallEdges.has('apply_budget->finalize_packet'));
  assert.ok(recallEdges.has('search_wiki->finalize_packet'));
  const rememberTopology = await buildRememberGraph(runtime).getGraph();
  const rememberEdges = new Set(rememberTopology.edges.map((edge) => `${edge.source}->${edge.target}`));
  assert.ok(rememberEdges.has('write_ledger_pending->complete_mem0_authority'));
  assert.ok(rememberEdges.has('complete_mem0_authority->complete_graphiti_authority'));

  const operationEvents: string[] = [];
  const operationRuntime = runtime as MemoryRuntime & {
    writeCanonical: MemoryRuntime['writeCanonical'];
    projectMem0: MemoryRuntime['projectMem0'];
    projectGraphiti: MemoryRuntime['projectGraphiti'];
    finalizeRemember: MemoryRuntime['finalizeRemember'];
  };
  operationRuntime.events.on('canonical_written', () => operationEvents.push('canonical-only'));
  const secondInput = { content: 'A second command.', scope: 'repo' as const, project_id: 'hippo', source_refs: ['explicit:user'], review_approved: true };
  const evaluation = await operationRuntime.classify(secondInput);
  const operation = await operationRuntime.writeCanonical(secondInput, evaluation);
  assert.deepEqual(operationEvents, ['canonical-only']);
  assert.deepEqual(operation.projection_results, {});
  await operationRuntime.projectMem0(operation);
  assert.deepEqual(operationEvents, ['canonical-only']);
  await operationRuntime.projectGraphiti(operation);
  assert.deepEqual(operationEvents, ['canonical-only']);
  assert.deepEqual(events, ['markdown', 'graphiti', 'markdown', 'graphiti']);
  assert.equal((await operationRuntime.finalizeRemember(operation)).status, 'stored');

  const maintenance = new MemoryMaintenance(runtime.memories, runtime.backendAdapters(), () => '2026-07-16T13:00:00.000Z', runtime.audit);
  const reviewNodes = new Set(Object.keys((await buildReviewGraph(runtime).getGraph()).nodes));
  const reconciliationNodes = new Set(Object.keys((await buildReconciliationGraph(maintenance).getGraph()).nodes));
  const forgetNodes = new Set(Object.keys((await buildForgetGraph(maintenance).getGraph()).nodes));
  assert.ok(reviewNodes.has('apply_review'));
  assert.ok(reconciliationNodes.has('apply_reconciliation'));
  assert.ok(forgetNodes.has('apply_forget'));
  const lifecycle = new LangGraphMemoryRuntime(runtime, maintenance);
  await assert.rejects(lifecycle.forget({ id: 'mem_graph_2', action: 'archive', confirmed: false }), /confirmation/i);
  assert.equal((await runtime.memories.readById('mem_graph_2')).metadata.status, 'active');
  await lifecycle.forget({ id: 'mem_graph_2', action: 'archive', confirmed: true });
  assert.equal((await runtime.memories.readById('mem_graph_2')).metadata.status, 'archived');
  await rm(parent, { recursive: true, force: true });
});
