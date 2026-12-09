import assert from 'node:assert/strict';
import test from 'node:test';
import { graphitiMemoryType, graphitiRememberArgs } from './graphiti.js';
import { validateDecision } from '../policy.js';

const decision = {
  decision: 'store' as const,
  backend: 'graphiti' as const,
  type: 'entity_fact' as const,
  confidence: 1,
  canonical_memory: 'Hippo connects importance to Graphiti.',
  scope: 'project' as const,
  entities: [],
  sensitivity: 'safe' as const,
  conflict: false,
  conflict_policy: 'none' as const,
  dedupe_key: 'importance-test',
  reason: 'test'
};

test('GraphitiBackend passes memory_type to add_memory', async () => {
  const args = graphitiRememberArgs(decision, 'graphical-mem0', 'project');

  assert.equal(args.memory_type, 'entity_fact');
});

test('GraphitiBackend does not pass importance to add_memory', async () => {
  const args = graphitiRememberArgs(decision, 'graphical-mem0', 'project');

  assert.equal('importance' in args, false);
});

test('GraphitiBackend maps user_profile to preference for decay', async () => {
  assert.equal(graphitiMemoryType('user_profile'), 'preference');
});

test('policy keeps non-store decisions on no backend', () => {
  const result = validateDecision({ ...decision, decision: 'skip', backend: 'none', type: 'entity_fact' });

  assert.equal(result.decision, 'skip');
  assert.equal(result.backend, 'none');
});
