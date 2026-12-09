import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ProposalStore } from './proposals.js';
import { MarkdownMemoryStore } from './store.js';
import { resolveMemoryWorkspace } from './workspace.js';

test('proposal inbox stores review metadata without exposing proposals as active memories', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-proposal-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const proposals = new ProposalStore(workspace);
  const memories = new MarkdownMemoryStore(workspace);

  const created = await proposals.create({
    id: 'proposal_001',
    candidate: 'The user prefers concise project updates.',
    created_at: '2026-07-16T12:00:00.000Z',
    source_refs: ['session:abc'],
    classification: { memory_type: 'preference', confidence: 'moderate', reason: 'Stable preference.' },
    policy: { decision: 'ask', reasons: ['Review required.'] },
    duplicate_ids: [],
    conflict_ids: [],
    recommended_action: 'approve'
  });

  assert.equal((await stat(created.path)).mode & 0o777, 0o600);
  assert.deepEqual(await proposals.read('proposal_001'), created);
  assert.deepEqual((await proposals.list()).map((proposal) => proposal.id), ['proposal_001']);
  assert.deepEqual(await memories.list({ status: 'active' }), []);

  await rm(parent, { recursive: true, force: true });
});

test('proposal inbox atomically permits only one concurrent create per ID', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-proposal-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const proposals = new ProposalStore(workspace);
  const base = {
    id: 'proposal_race', created_at: '2026-07-16T12:00:00.000Z', source_refs: ['session:abc'],
    classification: { memory_type: 'preference' as const, confidence: 'moderate' as const, reason: 'Stable preference.' },
    policy: { decision: 'ask' as const, reasons: ['Review required.'] }, duplicate_ids: [], conflict_ids: [],
    recommended_action: 'approve' as const
  };

  const results = await Promise.allSettled([
    proposals.create({ ...base, candidate: 'First candidate.' }),
    proposals.create({ ...base, candidate: 'Second candidate.' })
  ]);

  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal((await proposals.list()).length, 1);
  assert.deepEqual((await readdir(workspace.proposals)).filter((name) => name.endsWith('.tmp')), []);
  await rm(parent, { recursive: true, force: true });
});
