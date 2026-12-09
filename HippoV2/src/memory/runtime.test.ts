import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MemoryRuntime, type MemoryBackendAdapters, type MemoryClassifier, type MemoryPolicy } from './runtime.js';
import { resolveMemoryWorkspace } from './workspace.js';

function classifier(memoryType: 'preference' | 'procedure' = 'preference'): MemoryClassifier {
  return { classify: async (content) => ({
    memory_type: memoryType,
    confidence: 'strong',
    canonical_memory: content,
    title: memoryType === 'preference' ? 'Response preference' : 'Test procedure',
    target_backends: memoryType === 'preference' ? ['markdown', 'mem0', 'local_index'] : ['markdown', 'graphiti', 'local_index'],
    reason: 'Stable memory.'
  }) };
}

const storePolicy: MemoryPolicy = { evaluate: async () => ({ decision: 'store', reasons: ['Safe explicit memory.'] }) };

async function setup(adapters: MemoryBackendAdapters, selectedClassifier: MemoryClassifier = classifier()) {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-runtime-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const runtime = new MemoryRuntime({
    workspace,
    classifier: selectedClassifier,
    policy: storePolicy,
    adapters,
    now: () => '2026-07-16T12:00:00.000Z',
    createId: () => 'mem_001'
  });
  return { parent, runtime };
}

test('remember writes canonical Markdown before derived Mem0 projection and saves backend refs', async () => {
  const events: string[] = [];
  const { parent, runtime } = await setup({
    mem0: {
      add: async (input) => {
        assert.equal(input.metadata.operation_state, 'pending');
        assert.equal(input.metadata.authority, 'mem0');
        events.push('mem0');
        return { ids: ['mem0_1'] };
      },
      search: async () => []
    },
    graphiti: {
      add: async () => { events.push('graphiti'); return { episode_ids: [], fact_ids: [] }; },
      search: async () => []
    }
  });
  runtime.events.on('canonical_written', () => events.push('markdown'));

  const result = await runtime.remember({ content: 'The user prefers concise answers.', scope: 'global', source_refs: ['explicit:user'] });

  assert.equal(result.status, 'stored');
  assert.deepEqual(events, ['markdown', 'mem0']);
  const ledger = await runtime.memories.readById('mem_001');
  assert.deepEqual(ledger.metadata.backend_refs.mem0, ['mem0_1']);
  assert.equal(ledger.metadata.operation_state, 'completed');
  assert.equal(ledger.metadata.authority, 'mem0');
  await rm(parent, { recursive: true, force: true });
});

test('remember retains Markdown and reports partial success when a projection fails', async () => {
  const { parent, runtime } = await setup({
    mem0: { add: async () => { throw new Error('offline'); }, search: async () => [] }
  });

  const result = await runtime.remember({ content: 'The user prefers concise answers.', scope: 'global', source_refs: ['explicit:user'] });

  assert.equal(result.status, 'stored_with_backend_errors');
  assert.match(result.backend_errors.mem0 ?? '', /offline/);
  const failedLedger = await runtime.memories.readById('mem_001');
  assert.equal(failedLedger.body, 'The user prefers concise answers.');
  assert.equal(failedLedger.metadata.operation_state, 'failed');
  assert.match(failedLedger.metadata.last_backend_error ?? '', /offline/);
  await rm(parent, { recursive: true, force: true });
});

test('remember retains Markdown and reports audit failure without producing a false write failure', async () => {
  const { parent, runtime } = await setup({});
  runtime.audit.append = async () => { throw new Error('audit disk full'); };

  const result = await runtime.remember({ content: 'The user prefers concise answers.', scope: 'global', source_refs: ['explicit:user'] });

  assert.equal(result.status, 'stored_with_backend_errors');
  assert.match(result.backend_errors.audit ?? '', /disk full/);
  assert.equal((await runtime.memories.readById('mem_001')).body, 'The user prefers concise answers.');
  await rm(parent, { recursive: true, force: true });
});

test('remember skips exact canonical duplicates before backend projection', async () => {
  let writes = 0;
  const { parent, runtime } = await setup({
    mem0: { add: async () => { writes += 1; return { ids: ['m'] }; }, search: async () => [] }
  });
  await runtime.remember({ content: 'The user prefers concise answers.', scope: 'global', source_refs: ['explicit:user'] });

  const duplicate = await runtime.remember({ content: '  The USER prefers concise answers.  ', scope: 'global', source_refs: ['explicit:user'] });

  assert.equal(duplicate.status, 'duplicate');
  assert.deepEqual(duplicate.duplicate_ids, ['mem_001']);
  assert.equal(writes, 1);
  await rm(parent, { recursive: true, force: true });
});

test('recall uses live domain authorities and exposes ledger backup only when explicitly requested', async () => {
  const { parent, runtime } = await setup({
    mem0: {
      add: async () => ({ ids: ['mem0_1'] }),
      search: async () => { throw new Error('mem0 unavailable'); }
    },
    graphiti: { add: async () => ({ episode_ids: [], fact_ids: [] }), search: async () => [] }
  });
  await runtime.remember({ content: 'The user prefers concise project updates.', scope: 'global', source_refs: ['explicit:user'] });

  const live = await runtime.recall({ query: 'user preference concise project updates', scope: 'global', max_sources: 1, max_characters: 500 });
  assert.deepEqual(live.sources, []);
  assert.match(live.backend_errors.mem0 ?? '', /unavailable/);
  assert.ok(!live.route.searched_backends.includes('ledger'));

  const fallback = await runtime.recall({
    query: 'user preference concise project updates', scope: 'global',
    include_ledger_fallback: true, max_sources: 1, max_characters: 500
  });
  assert.equal(fallback.sources[0]?.backend, 'ledger');
  assert.equal(fallback.sources[0]?.freshness, 'stale_backup');
  assert.equal(fallback.sources[0]?.authority, 'mem0');
  assert.ok(fallback.memory_brief.join(' ').length <= 500);
  await rm(parent, { recursive: true, force: true });
});

test('recall labels mapped and external Graphiti facts without inheriting query scope', async () => {
  const { parent, runtime } = await setup({
    graphiti: {
      add: async () => ({ episode_ids: ['episode_managed'], fact_ids: ['fact_managed'] }),
      search: async () => [
        { id: 'fact_managed', content: 'Managed project fact.' },
        { id: 'fact_external', content: 'External project fact.', scope: 'repo', project_id: 'hippo' },
        { id: 'fact_unscoped', content: 'Unscoped external fact.' }
      ]
    }
  }, classifier('procedure'));
  await runtime.remember({ content: 'Managed project fact.', scope: 'repo', project_id: 'hippo', source_refs: ['explicit:user'] });

  const packet = await runtime.recall({ query: 'project fact', scope: 'repo', project_id: 'hippo' });
  assert.deepEqual(packet.sources.map((source) => [source.id, source.management]), [
    ['fact_managed', 'hippo_managed'],
    ['fact_external', 'external_untracked']
  ]);
  assert.ok(packet.sources.every((source) => source.backend === 'graphiti' && source.freshness === 'live'));
  await rm(parent, { recursive: true, force: true });
});

test('ledger status alone does not override live Graphiti authority and cross-project results stay excluded', async () => {
  const { parent, runtime } = await setup({
    graphiti: {
      add: async () => ({ episode_ids: ['episode_archived'], fact_ids: [] }),
      search: async () => [
        { id: 'episode_archived', content: 'Archived procedure.', scope: 'repo', project_id: 'hippo' },
        { id: 'other_project', content: 'Private other project fact.', scope: 'repo', project_id: 'other' }
      ]
    }
  }, classifier('procedure'));
  await runtime.remember({ content: 'Archived procedure.', scope: 'repo', project_id: 'hippo', source_refs: ['explicit:user'] });
  const current = await runtime.memories.readById('mem_001');
  await runtime.memories.update({ metadata: { ...current.metadata, status: 'archived' }, body: current.body });

  const packet = await runtime.recall({ query: 'procedure project fact', scope: 'repo', project_id: 'hippo' });

  assert.equal(packet.sources.length, 1);
  assert.equal(packet.sources[0]?.id, 'episode_archived');
  assert.equal(packet.sources[0]?.management, 'hippo_managed');
  await rm(parent, { recursive: true, force: true });
});

test('conflicting same-subject memories archive live authority targets before superseding', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-runtime-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  let sequence = 0;
  const runtime = new MemoryRuntime({
    workspace,
    classifier: classifier('procedure'),
    policy: storePolicy,
    adapters: { graphiti: { add: async () => ({ episode_ids: ['graphiti-id'], fact_ids: [] }), search: async () => [] } },
    now: () => '2026-07-16T12:00:00.000Z',
    createId: () => `mem_conflict_${++sequence}`,
    createProposalId: () => 'proposal_conflict'
  });
  const lifecycleCalls: Array<{ id: string; action: string }> = [];
  runtime.setLifecycleManager({
    applyForget: async (action) => {
      lifecycleCalls.push(action);
      const target = await runtime.memories.readById(action.id);
      await runtime.memories.update({
        metadata: { ...target.metadata, status: 'archived', backend_refs: { ...target.metadata.backend_refs, graphiti: { episode_ids: [], fact_ids: [] } } },
        body: target.body
      });
    }
  });
  const first = await runtime.remember({ content: 'Run npm test before pushing.', scope: 'repo', project_id: 'hippo', source_refs: ['explicit:user'] });
  assert.equal(first.status, 'stored');

  const conflict = await runtime.remember({ content: 'Run npm test and typecheck before pushing.', scope: 'repo', project_id: 'hippo', source_refs: ['explicit:user'] });
  assert.equal(conflict.status, 'needs_review');
  assert.deepEqual((await runtime.proposals.read('proposal_conflict')).conflict_ids, ['mem_conflict_1']);

  await assert.rejects(runtime.reviewProposal('proposal_conflict', 'supersede', false, ['mem_conflict_1']), /confirmation/i);
  const superseded = await runtime.reviewProposal('proposal_conflict', 'supersede', true, ['mem_conflict_1']);
  assert.equal(superseded.status, 'stored');
  const oldMemory = await runtime.memories.readById('mem_conflict_1');
  assert.deepEqual(lifecycleCalls, [{ id: 'mem_conflict_1', action: 'archive' }]);
  assert.equal(oldMemory.metadata.status, 'superseded');
  assert.deepEqual(oldMemory.metadata.backend_refs.graphiti.episode_ids, []);
  assert.deepEqual((await runtime.memories.readById('mem_conflict_2')).metadata.supersedes, ['mem_conflict_1']);
  await rm(parent, { recursive: true, force: true });
});

test('supersede review keeps existing authority memory when replacement write fails', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-runtime-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  let sequence = 0;
  const runtime = new MemoryRuntime({
    workspace,
    classifier: classifier('procedure'),
    policy: storePolicy,
    adapters: { graphiti: { add: async () => { if (sequence > 1) throw new Error('graphiti offline'); return { episode_ids: ['graphiti-live'], fact_ids: [] }; }, search: async () => [] } },
    now: () => '2026-07-16T12:00:00.000Z',
    createId: () => `mem_fail_${++sequence}`,
    createProposalId: () => 'proposal_fail'
  });
  const lifecycleCalls: Array<{ id: string; action: string }> = [];
  runtime.setLifecycleManager({ applyForget: async (action) => { lifecycleCalls.push(action); } });
  assert.equal((await runtime.remember({ content: 'Run npm test before pushing.', scope: 'repo', project_id: 'hippo', source_refs: ['explicit:user'] })).status, 'stored');
  assert.equal((await runtime.remember({ content: 'Run npm test and typecheck before pushing.', scope: 'repo', project_id: 'hippo', source_refs: ['explicit:user'] })).status, 'needs_review');

  const result = await runtime.reviewProposal('proposal_fail', 'supersede', true, ['mem_fail_1']);

  assert.equal(result.status, 'stored_with_backend_errors');
  assert.deepEqual(lifecycleCalls, []);
  assert.equal((await runtime.memories.readById('mem_fail_1')).metadata.status, 'active');
  assert.deepEqual((await runtime.memories.readById('mem_fail_1')).metadata.backend_refs.graphiti.episode_ids, ['graphiti-live']);
  await rm(parent, { recursive: true, force: true });
});

test('proposal rejection creates no active memory and records review state', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-runtime-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const runtime = new MemoryRuntime({
    workspace,
    classifier: classifier(),
    policy: { evaluate: async () => ({ decision: 'ask', reasons: ['Review.'] }) },
    createProposalId: () => 'proposal_reject'
  });
  await runtime.remember({ content: 'Maybe prefer terse replies.', scope: 'global', source_refs: ['session:abc'] });
  await runtime.reviewProposal('proposal_reject', 'reject', true);
  assert.deepEqual(await runtime.memories.list({ status: 'active' }), []);
  assert.equal((await runtime.proposals.read('proposal_reject')).review_state, 'rejected');
  assert.ok((await runtime.audit.list()).some((event) => event.event === 'proposal_rejected'));
  await rm(parent, { recursive: true, force: true });
});

test('remember writes uncertain candidates to the proposal inbox instead of active memory', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-runtime-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const runtime = new MemoryRuntime({
    workspace,
    classifier: classifier(),
    policy: { evaluate: async () => ({ decision: 'ask', reasons: ['Human review required.'] }) },
    now: () => '2026-07-16T12:00:00.000Z',
    createProposalId: () => 'proposal_runtime'
  });

  const result = await runtime.remember({ content: 'The user may prefer terse updates.', scope: 'global', source_refs: ['session:abc'] });

  assert.equal(result.status, 'needs_review');
  assert.equal(result.proposal_id, 'proposal_runtime');
  assert.equal((await runtime.proposals.list()).length, 1);
  assert.deepEqual(await runtime.memories.list(), []);
  await assert.rejects(runtime.reviewProposal('proposal_runtime', 'approve', false), /confirmation/i);
  const approved = await runtime.reviewProposal('proposal_runtime', 'approve', true);
  assert.equal(approved.status, 'stored_with_backend_errors');
  assert.equal((await runtime.memories.list({ status: 'active' })).length, 1);
  assert.equal((await runtime.proposals.read('proposal_runtime')).review_state, 'approved');
  await rm(parent, { recursive: true, force: true });
});
