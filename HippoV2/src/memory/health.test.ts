import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkMemoryHealth } from './health.js';
import { resolveMemoryWorkspace } from './workspace.js';

test('health bounds backend probes and reports outages and unchecked adapters safely', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-health-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const health = await checkMemoryHealth(workspace, {
    mem0: { add: async () => ({ ids: [] }), search: async () => [], health: async () => ({ ok: false, detail: 'token=secret remote body' }) },
    graphiti: { add: async () => ({ episode_ids: [], fact_ids: [] }), search: async () => [] }
  }, { probeTimeoutMs: 50 });
  assert.equal(health.workspace.writable, true);
  assert.equal(health.backends.mem0.status, 'unreachable');
  assert.equal(health.backends.graphiti.status, 'unchecked');
  assert.ok(health.next_actions.some((action) => /mem0/i.test(action)));
  assert.doesNotMatch(JSON.stringify(health), /token=secret/);
  await rm(parent, { recursive: true, force: true });
});

test('health initializes and reports fresh local layers without requiring projections', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-health-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });

  const health = await checkMemoryHealth(workspace, {});

  assert.equal(health.workspace.ready, true);
  assert.equal(health.memories.valid, true);
  assert.equal(health.proposals.count, 0);
  assert.equal(health.backends.mem0.status, 'not_configured');
  assert.equal(health.backends.graphiti.status, 'not_configured');
  await rm(parent, { recursive: true, force: true });
});
