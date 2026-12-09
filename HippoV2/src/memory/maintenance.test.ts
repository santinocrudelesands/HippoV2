import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AuditLog } from './audit.js';
import { MemoryMaintenance } from './maintenance.js';
import type { CanonicalMemoryMetadata } from './schema.js';
import { MarkdownMemoryStore } from './store.js';
import { resolveMemoryWorkspace } from './workspace.js';

function metadata(): CanonicalMemoryMetadata {
  return {
    id: 'm1', title: 'Concise replies', scope: 'global', visibility: 'private', memory_type: 'preference',
    status: 'active', review_state: 'approved', confidence: 'strong', created_at: '2026-07-16T12:00:00.000Z',
    updated_at: '2026-07-16T12:00:00.000Z', source_refs: ['explicit:user'],
    backend_refs: { mem0: ['mem0_1'], graphiti: { episode_ids: [], fact_ids: [] } },
    authority: 'mem0', operation_state: 'completed', hippo_managed: true,
    supersedes: [], superseded_by: []
  };
}

test('forgetting previews candidates and archives only with confirmation', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-maintenance-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new MarkdownMemoryStore(workspace);
  await store.write({ metadata: metadata(), body: 'The user prefers concise replies.' });
  const audit = new AuditLog(workspace, () => '2026-07-16T13:00:00.000Z');
  const events: string[] = [];
  const maintenance = new MemoryMaintenance(store, {
    mem0: {
      add: async () => ({ ids: [] }), search: async () => [],
      delete: async () => {
        assert.equal((await store.readById('m1')).metadata.status, 'active');
        events.push('mem0_deleted');
      }
    }
  }, () => '2026-07-16T13:00:00.000Z', audit);

  const preview = await maintenance.previewForget('concise');
  assert.deepEqual(preview.map((item) => item.id), ['m1']);
  assert.deepEqual(preview[0]?.backend_refs.mem0, ['mem0_1']);
  await assert.rejects(maintenance.applyForget({ id: 'm1', action: 'archive' }, false), /confirmation/i);
  await maintenance.applyForget({ id: 'm1', action: 'archive' }, true);
  const archived = await store.readById('m1');
  assert.equal(archived.metadata.status, 'archived');
  assert.equal(archived.metadata.operation_state, 'completed');
  assert.deepEqual(archived.metadata.backend_refs.mem0, []);
  assert.deepEqual(events, ['mem0_deleted']);
  assert.ok((await audit.list()).some((event) => event.event === 'memory_archived'));

  await rm(parent, { recursive: true, force: true });
});

test('archive remains pending when the authoritative backend cannot remove the memory', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-maintenance-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new MarkdownMemoryStore(workspace);
  await store.write({ metadata: metadata(), body: 'The user prefers concise replies.' });
  const maintenance = new MemoryMaintenance(store, {
    mem0: {
      add: async () => ({ ids: [] }), search: async () => [],
      delete: async () => { throw new Error('Authorization: Bearer top-secret-token'); }
    }
  });

  await assert.rejects(
    maintenance.applyForget({ id: 'm1', action: 'archive' }, true),
    (error: Error) => error.message.includes('[redacted]') && !error.message.includes('top-secret-token')
  );
  const retained = await store.readById('m1');
  assert.equal(retained.metadata.status, 'active');
  assert.equal(retained.metadata.operation_state, 'failed');
  assert.doesNotMatch(retained.metadata.last_backend_error ?? '', /top-secret-token/);
  assert.match(retained.metadata.last_backend_error ?? '', /\[redacted\]/);
  await rm(parent, { recursive: true, force: true });
});

test('hard delete uses exact canonical backend refs and explicit confirmation', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-maintenance-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new MarkdownMemoryStore(workspace);
  await store.write({ metadata: metadata(), body: 'The user prefers concise replies.' });
  let deleted: string[] = [];
  const maintenance = new MemoryMaintenance(store, { mem0: { add: async () => ({ ids: [] }), search: async () => [], delete: async (ids) => { deleted = ids; } } });

  await maintenance.applyForget({ id: 'm1', action: 'hard_delete' }, true);

  assert.deepEqual(deleted, ['mem0_1']);
  await assert.rejects(store.readById('m1'), /not found/);
  await rm(parent, { recursive: true, force: true });
});

test('hard delete refuses to remove canonical memory when a referenced backend cannot delete', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-maintenance-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new MarkdownMemoryStore(workspace);
  await store.write({ metadata: metadata(), body: 'The user prefers concise replies.' });

  await assert.rejects(
    new MemoryMaintenance(store, {}).applyForget({ id: 'm1', action: 'hard_delete' }, true),
    /Mem0 deletion is unavailable/
  );
  assert.equal((await store.readById('m1')).metadata.status, 'active');
  await rm(parent, { recursive: true, force: true });
});

test('reconciliation distinguishes missing expected projections from uncheckable references and repairs safely', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-maintenance-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new MarkdownMemoryStore(workspace);
  await store.write({
    metadata: { ...metadata(), backend_refs: { mem0: [], graphiti: { episode_ids: ['episode_1'], fact_ids: [] } } },
    body: 'The user prefers concise replies.'
  });
  const maintenance = new MemoryMaintenance(store, {
    mem0: { add: async () => ({ ids: ['mem0_repaired'] }), search: async () => [] },
    graphiti: { add: async () => ({ episode_ids: [], fact_ids: [] }), search: async () => [] }
  }, () => '2026-07-16T14:00:00.000Z', new AuditLog(workspace));

  const issues = await maintenance.previewReconciliation();
  assert.ok(issues.some((issue) => issue.backend === 'mem0' && issue.state === 'missing'));
  assert.ok(issues.some((issue) => issue.backend === 'graphiti' && issue.state === 'uncheckable'));
  await assert.rejects(maintenance.applyReconciliation(issues.filter((issue) => issue.backend === 'mem0'), false), /confirmation/i);
  await maintenance.applyReconciliation(issues.filter((issue) => issue.backend === 'mem0'), true);
  assert.deepEqual((await store.readById('m1')).metadata.backend_refs.mem0, ['mem0_repaired']);
  await rm(parent, { recursive: true, force: true });
});

test('reconciliation preserves valid remote refs while replacing only missing refs', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-maintenance-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new MarkdownMemoryStore(workspace);
  await store.write({
    metadata: { ...metadata(), backend_refs: { mem0: ['old-good', 'old-missing'], graphiti: { episode_ids: [], fact_ids: [] } } },
    body: 'The user prefers concise replies.'
  });
  const maintenance = new MemoryMaintenance(store, {
    mem0: {
      add: async () => ({ ids: ['new-id'] }), search: async () => [],
      exists: async () => [true, false]
    }
  });

  const issue = (await maintenance.previewReconciliation())[0];
  assert.deepEqual(issue?.missing_refs?.memory_ids, ['old-missing']);
  await maintenance.applyReconciliation(issue ? [issue] : [], true);
  assert.deepEqual((await store.readById('m1')).metadata.backend_refs.mem0, ['old-good', 'new-id']);
  await rm(parent, { recursive: true, force: true });
});

test('reconciliation deduplicates stale Mem0 references even when the live adapter is unavailable', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-maintenance-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new MarkdownMemoryStore(workspace);
  await store.write({
    metadata: { ...metadata(), backend_refs: { mem0: ['duplicate-id', 'duplicate-id'], graphiti: { episode_ids: [], fact_ids: [] } } },
    body: 'The user prefers concise replies.'
  });
  const maintenance = new MemoryMaintenance(store, {});

  const stale = (await maintenance.previewReconciliation()).filter((issue) => issue.backend === 'mem0' && issue.state === 'stale');
  assert.equal(stale.length, 1);
  await maintenance.applyReconciliation(stale, true);
  assert.deepEqual((await store.readById('m1')).metadata.backend_refs.mem0, ['duplicate-id']);
  await rm(parent, { recursive: true, force: true });
});

test('reconciliation apply independently refuses unsupported stale Graphiti repairs', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-maintenance-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new MarkdownMemoryStore(workspace);
  await store.write({ metadata: metadata(), body: 'The user prefers concise replies.' });
  let additions = 0;
  const maintenance = new MemoryMaintenance(store, {
    graphiti: {
      add: async () => { additions += 1; return { episode_ids: ['unexpected'], fact_ids: [] }; },
      search: async () => []
    }
  });

  await assert.rejects(maintenance.applyReconciliation([
    { canonical_id: 'm1', backend: 'graphiti', state: 'stale', reason: 'Unsupported cleanup.' }
  ], true), /cannot be applied automatically/i);
  assert.equal(additions, 0);
  await rm(parent, { recursive: true, force: true });
});

test('partial hard delete clears completed refs and retains canonical memory for retry', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-maintenance-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new MarkdownMemoryStore(workspace);
  await store.write({
    metadata: { ...metadata(), backend_refs: { mem0: ['mem0_1'], graphiti: { episode_ids: ['episode_1'], fact_ids: ['fact_1'] } } },
    body: 'The user prefers concise replies.'
  });
  const maintenance = new MemoryMaintenance(store, {
    mem0: { add: async () => ({ ids: [] }), search: async () => [], delete: async () => undefined },
    graphiti: {
      add: async () => ({ episode_ids: [], fact_ids: [] }), search: async () => [],
      delete: async () => { throw new Error('graphiti offline'); }
    }
  });

  await assert.rejects(maintenance.applyForget({ id: 'm1', action: 'hard_delete' }, true), /graphiti offline/);
  const retained = await store.readById('m1');
  assert.deepEqual(retained.metadata.backend_refs.mem0, []);
  assert.deepEqual(retained.metadata.backend_refs.graphiti.episode_ids, ['episode_1']);
  await rm(parent, { recursive: true, force: true });
});
