import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDreamReview, dedupeDreamEpisodeDeletes, filterDreamMemoriesByWindow, isDiagnosticMemory, normalizeDreamText, selectDreamActions } from './dream.js';

const now = new Date('2026-07-13T00:00:00.000Z');
const recent = '2026-07-12T12:00:00.000Z';

test('dream normalizes memory text for exact duplicate grouping', () => {
  assert.equal(normalizeDreamText('- `User prefers concise answers.`'), 'user prefers concise answers');
});

test('dream identifies diagnostic memories', () => {
  assert.equal(isDiagnosticMemory('diagnostic marker hippo-live-importance-e2e-20260711'), true);
  assert.equal(isDiagnosticMemory('User prefers concise answers.'), false);
});

test('dream review blocks Mem0 deletion until delete support exists', () => {
  const review = buildDreamReview([
    { backend: 'mem0', id: 'mem0-a', content: 'User prefers concise answers.', created_at: recent },
    { backend: 'mem0', id: 'mem0-b', content: 'User prefers concise answers.', created_at: recent }
  ], { scope: 'project', project_id: 'graphical-mem0', focus: 'all', limit: 25, now });

  assert.equal(review.actions.length, 0);
  assert.equal(review.blocked_actions.length, 1);
  assert.equal(review.blocked_actions[0]?.kind, 'delete_mem0');
  assert.equal(review.blocked_actions[0]?.apply_all_eligible, false);
});

test('dream review keeps Graphiti diagnostic facts report-only without episode UUIDs', () => {
  const review = buildDreamReview([
    { backend: 'graphiti', id: 'fact-a', content: 'diagnostic marker hippo-live-importance-e2e-20260711', created_at: recent }
  ], { scope: 'project', project_id: 'graphical-mem0', focus: 'diagnostics', limit: 25, now });

  assert.equal(review.actions.length, 1);
  assert.equal(review.actions[0]?.kind, 'report_only');
  assert.equal(review.actions[0]?.apply_all_eligible, false);
});

test('dream review makes Graphiti diagnostic facts deletable with episode UUIDs', () => {
  const review = buildDreamReview([
    { backend: 'graphiti', id: 'fact-a', episode_ids: ['episode-a'], content: 'diagnostic marker hippo-live-importance-e2e-20260711', created_at: recent }
  ], { scope: 'project', project_id: 'graphical-mem0', focus: 'diagnostics', limit: 25, now });

  assert.equal(review.actions.length, 1);
  assert.equal(review.actions[0]?.kind, 'delete_graphiti_episode');
  assert.deepEqual(review.actions[0]?.source_ids, ['fact-a']);
  assert.deepEqual(review.actions[0]?.episode_ids, ['episode-a']);
  assert.equal(review.actions[0]?.safety, 'needs_approval');
  assert.equal(review.actions[0]?.apply_all_eligible, false);
});

test('dream review filters candidates to the configured time window', () => {
  const memories = filterDreamMemoriesByWindow([
    { backend: 'graphiti', id: 'recent', content: 'recent', created_at: '2026-07-12T23:00:00.000Z' },
    { backend: 'graphiti', id: 'old', content: 'old', created_at: '2026-07-11T23:59:59.000Z' },
    { backend: 'graphiti', id: 'missing', content: 'missing' }
  ], new Date('2026-07-12T00:00:00.000Z'), now);

  assert.deepEqual(memories.map((memory) => memory.id), ['recent']);
});

test('dream apply selection requires explicit confirmation', () => {
  const review = buildDreamReview([], { scope: 'project', focus: 'all', limit: 25, now: new Date() });

  assert.throws(() => selectDreamActions(review, { confirm: false, apply_all_safe: true }), /confirm=true/);
});

test('dream apply-all safe selects only eligible safe actions', () => {
  const review = buildDreamReview([], { scope: 'project', focus: 'all', limit: 25, now: new Date() });
  review.actions = [
    { id: 'a', kind: 'report_only', safety: 'safe', apply_all_eligible: true, reason: 'safe', source_ids: [] },
    { id: 'b', kind: 'report_only', safety: 'needs_approval', apply_all_eligible: false, reason: 'manual', source_ids: [] }
  ];

  assert.deepEqual(selectDreamActions(review, { confirm: true, apply_all_safe: true }).map((action) => action.id), ['a']);
});

test('dream apply dedupes repeated Graphiti episode deletes', () => {
  const result = dedupeDreamEpisodeDeletes([
    { id: 'a', kind: 'delete_graphiti_episode', backend: 'graphiti', safety: 'needs_approval', apply_all_eligible: false, reason: 'first', source_ids: ['fact-a'], episode_ids: ['episode-a'] },
    { id: 'b', kind: 'delete_graphiti_episode', backend: 'graphiti', safety: 'needs_approval', apply_all_eligible: false, reason: 'duplicate', source_ids: ['fact-b'], episode_ids: ['episode-a'] },
    { id: 'c', kind: 'delete_graphiti_episode', backend: 'graphiti', safety: 'needs_approval', apply_all_eligible: false, reason: 'other', source_ids: ['fact-c'], episode_ids: ['episode-c'] }
  ]);

  assert.deepEqual(result.selected.map((action) => action.id), ['a', 'c']);
  assert.deepEqual(result.skipped, [{ action_id: 'b', reason: 'Duplicate Graphiti episode delete skipped; episode episode-a is already selected.' }]);
});
