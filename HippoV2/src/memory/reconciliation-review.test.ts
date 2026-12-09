import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { reviewReconciliationIssues } from './reconciliation-review.js';

test('reconciliation reviewer approves bounded missing repairs and rejects unsafe states', async () => {
  const result = await reviewReconciliationIssues([
    { canonical_id: 'memory_missing', backend: 'mem0', state: 'missing', reason: 'missing', missing_refs: { memory_ids: ['mem0_missing'] } },
    { canonical_id: 'memory_unknown', backend: 'graphiti', state: 'uncheckable', reason: 'cannot verify' },
    { canonical_id: 'memory_bad', backend: 'graphiti', state: 'stale', reason: 'unsupported cleanup' }
  ], { mode: 'deterministic' });

  assert.deepEqual(result.approved.map((issue) => issue.canonical_id), ['memory_missing']);
  assert.deepEqual(result.rejected.map((decision) => decision.issue.canonical_id), ['memory_unknown', 'memory_bad']);
});

test('reconciliation reviewer loads model settings from a separate .env.reconcile file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hippo-review-'));
  const previousCwd = process.cwd();
  const originalFetch = globalThis.fetch;
  const names = [
    'HIPPO_RECONCILE_REVIEW_MODE',
    'HIPPO_RECONCILE_REVIEW_MODEL',
    'HIPPO_RECONCILE_REVIEW_ENDPOINT',
    'HIPPO_RECONCILE_REVIEW_TIMEOUT_MS'
  ];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));

  try {
    for (const name of names) delete process.env[name];
    await writeFile(join(directory, '.env.reconcile'), [
      'HIPPO_RECONCILE_REVIEW_MODE=ollama',
      'HIPPO_RECONCILE_REVIEW_MODEL=test-review-model:latest',
      'HIPPO_RECONCILE_REVIEW_ENDPOINT=http://review.test/api/chat',
      'HIPPO_RECONCILE_REVIEW_TIMEOUT_MS=2500'
    ].join('\n'), 'utf8');
    process.chdir(directory);

    globalThis.fetch = (async (input, init) => {
      assert.equal(String(input), 'http://review.test/api/chat');
      const body = JSON.parse(String(init?.body)) as { model?: string };
      assert.equal(body.model, 'test-review-model:latest');
      return new Response(JSON.stringify({ message: { content: '{"decision":"approve","reason":"bounded repair"}' } }), { status: 200 });
    }) as typeof fetch;

    const result = await reviewReconciliationIssues([
      { canonical_id: 'memory_configured', backend: 'mem0', state: 'missing', reason: 'missing projection' }
    ]);
    assert.equal(result.decisions[0]?.reviewer, 'ollama');
    assert.equal(result.decisions[0]?.decision, 'approve');
  } finally {
    process.chdir(previousCwd);
    globalThis.fetch = originalFetch;
    for (const name of names) {
      const value = previous[name];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(directory, { recursive: true, force: true });
  }
});
