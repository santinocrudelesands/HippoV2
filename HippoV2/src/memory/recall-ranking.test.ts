import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRecallPlan, rankRecallCandidates } from './recall-ranking.js';
import type { RecallSource } from './runtime.js';

const source = (partial: Partial<RecallSource> & Pick<RecallSource, 'backend' | 'id' | 'content'>): RecallSource => ({
  authority: partial.backend === 'mem0' ? 'mem0' : partial.backend === 'graphiti' ? 'graphiti' : 'ledger',
  management: 'hippo_managed',
  freshness: partial.backend === 'ledger' ? 'stale_backup' : 'live',
  why_selected: '',
  ...partial
});

test('recall ranking prefers live authority duplicates over stale ledger backup', () => {
  const input = { query: 'concise project updates', scope: 'repo' as const, project_id: 'hippo', max_sources: 2, max_characters: 1_000 };
  const candidates = [
    source({ backend: 'mem0', id: 'z', canonical_id: 'operation-1', content: 'Concise project updates', scope: 'repo', project_id: 'hippo' }),
    source({ backend: 'ledger', authority: 'mem0', id: 'operation-1', content: 'Concise project updates', scope: 'repo', project_id: 'hippo', confidence: 'strong' }),
    source({ backend: 'ledger', authority: 'graphiti', id: 'other', content: 'Project updates can be detailed.', scope: 'repo', project_id: 'other' })
  ];

  const ranked = rankRecallCandidates(input, candidates);

  assert.deepEqual(ranked.map((item) => item.id), ['z', 'other']);
  assert.match(ranked[0]?.why_selected ?? '', /live domain-authority result/i);
  assert.equal(ranked[0]?.match, 'exact_phrase');
  assert.equal(ranked[0]?.canonical_id, 'operation-1');
});

test('recall plan routes project workflows to Graphiti and disables ledger by default', () => {
  const plan = buildRecallPlan({ query: 'How do I run the project workflow?', scope: 'project', project_id: 'hippo' }, { mem0: false, graphiti: true });
  assert.ok(plan.expected_types.includes('procedure'));
  assert.deepEqual(plan.enabled_backends, ['graphiti']);
  assert.deepEqual(plan.ignored_backends, [{ backend: 'ledger', reason: 'stale backup fallback was not explicitly requested' }]);
});

test('recall plan honors explicit authorities and reports unavailable authorities', () => {
  const plan = buildRecallPlan({ query: 'anything', authorities: ['mem0', 'graphiti'], include_ledger_fallback: true }, { mem0: true, graphiti: false });
  assert.deepEqual(plan.enabled_backends, ['mem0', 'ledger']);
  assert.deepEqual(plan.ignored_backends, [{ backend: 'graphiti', reason: 'requested domain authority is not configured' }]);
});
