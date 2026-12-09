import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadWikiTimeDecayPolicy } from './wiki-policy.js';

test('default wiki time decay policy is versioned and complete', async () => {
  const policy = await loadWikiTimeDecayPolicy();
  assert.equal(policy.policy_version, '1');
  assert.equal(policy.lexical.coverage_weight + policy.lexical.exact_phrase_weight, 1);
  assert.deepEqual(Object.keys(policy.kinds).sort(), ['concept', 'decision', 'entity', 'procedure', 'project', 'source', 'troubleshooting']);
});

test('wiki time decay policy rejects unexplained or invalid values', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'hippo-wiki-policy-'));
  const filename = path.join(directory, 'invalid.json');
  await writeFile(filename, JSON.stringify({ policy_version: 'bad', lexical: { coverage_weight: 2, exact_phrase_weight: 0 }, overdue_review_factor: 0.5, kinds: {} }));
  await assert.rejects(loadWikiTimeDecayPolicy(filename), /Invalid Wiki time-decay policy/);
});
