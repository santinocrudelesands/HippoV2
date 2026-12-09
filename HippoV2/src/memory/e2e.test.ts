import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DeterministicMemoryClassifier, SafeMemoryPolicy } from './defaults.js';
import { LangGraphMemoryRuntime } from './graph.js';
import { MemoryMaintenance } from './maintenance.js';
import { MemoryRuntime, type MemoryBackendAdapters } from './runtime.js';
import { resolveMemoryWorkspace } from './workspace.js';

test('end-to-end ledger-first authority workflow uses live authorities and archive removes authority refs', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-e2e-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const events: string[] = [];
  const ids = ['preference_1', 'procedure_1'];
  const adapters: MemoryBackendAdapters = {
    mem0: {
      add: async () => { events.push('mem0'); return { ids: ['mem0_1'] }; },
      search: async () => [{ id: 'mem0_1', content: 'I prefer concise project updates.', scope: 'global' }],
      delete: async () => { events.push('mem0_deleted'); }
    },
    graphiti: {
      add: async () => { events.push('graphiti'); return { episode_ids: ['episode_1'], fact_ids: [] }; },
      search: async () => [{ id: 'episode_1', content: 'Run npm test from the HippoV2 project.', scope: 'repo', project_id: 'hippo' }],
      delete: async () => { events.push('graphiti_deleted'); }
    }
  };
  const runtime = new MemoryRuntime({
    workspace, classifier: new DeterministicMemoryClassifier(), policy: new SafeMemoryPolicy(), adapters,
    createId: () => ids.shift() ?? 'unexpected'
  });
  runtime.events.on('canonical_written', () => events.push('markdown'));
  const graph = new LangGraphMemoryRuntime(runtime);

  await graph.remember({ content: 'I prefer concise project updates.', scope: 'global', source_refs: ['explicit:user'] });
  assert.deepEqual(events, ['markdown', 'mem0']);
  const preferenceRecall = await graph.recall({ query: 'concise project updates', authorities: ['mem0'] });
  assert.equal(preferenceRecall.sources[0]?.backend, 'mem0');
  assert.equal(preferenceRecall.sources[0]?.freshness, 'live');

  events.length = 0;
  await graph.remember({ content: 'Run npm test from the HippoV2 project.', scope: 'repo', project_id: 'hippo', source_refs: ['explicit:user'] });
  assert.deepEqual(events, ['markdown', 'graphiti']);
  const procedureRecall = await graph.recall({ query: 'npm test', scope: 'repo', project_id: 'hippo' });
  assert.equal(procedureRecall.sources[0]?.id, 'episode_1');
  assert.equal(procedureRecall.sources[0]?.backend, 'graphiti');

  events.length = 0;
  await new MemoryMaintenance(runtime.memories, adapters).applyForget({ id: 'procedure_1', action: 'archive' }, true);
  assert.deepEqual(events, ['graphiti_deleted']);
  const archived = await runtime.memories.readById('procedure_1');
  assert.equal(archived.metadata.status, 'archived');
  assert.deepEqual(archived.metadata.backend_refs.graphiti.episode_ids, []);
  await rm(parent, { recursive: true, force: true });
});
