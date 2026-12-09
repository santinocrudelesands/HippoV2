import assert from 'node:assert/strict';
import test from 'node:test';
import { DeterministicMemoryClassifier, SafeMemoryPolicy } from './defaults.js';

test('default classifier routes personal preferences to Mem0 and project procedures to Graphiti', async () => {
  const classifier = new DeterministicMemoryClassifier();
  const preference = await classifier.classify('I prefer concise answers.', { content: 'I prefer concise answers.', scope: 'global', source_refs: ['explicit:user'] });
  const procedure = await classifier.classify('Run npm test for this project.', { content: 'Run npm test for this project.', scope: 'repo', project_id: 'hippo', source_refs: ['explicit:user'] });

  assert.equal(preference.memory_type, 'preference');
  assert.ok(preference.target_backends.includes('mem0'));
  assert.equal(procedure.memory_type, 'procedure');
  assert.ok(procedure.target_backends.includes('graphiti'));
});

test('safe policy rejects secrets even when force is set', async () => {
  const policy = new SafeMemoryPolicy();
  const classification = await new DeterministicMemoryClassifier().classify('token: ghp_abcdefghijklmnopqrstuvwxyz1234567890', {
    content: 'token: ghp_abcdefghijklmnopqrstuvwxyz1234567890', scope: 'global', source_refs: ['explicit:user'], force: true
  });
  const result = await policy.evaluate({ content: 'token: ghp_abcdefghijklmnopqrstuvwxyz1234567890', scope: 'global', source_refs: ['explicit:user'], force: true }, classification);

  assert.equal(result.decision, 'reject');
});
