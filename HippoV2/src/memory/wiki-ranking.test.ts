import assert from 'node:assert/strict';
import test from 'node:test';
import { loadWikiTimeDecayPolicy } from './wiki-policy.js';
import { rankWikiPages, scoreWikiPage } from './wiki-ranking.js';

const now = new Date('2026-07-20T00:00:00.000Z');
const page = (overrides: Record<string, unknown> = {}) => ({
  id: 'page-a', kind: 'source' as const, title: 'Graphiti setup',
  body: 'Graphiti setup uses Neo4j.', source_path: '/docs/setup.md', source_hash: 'abc',
  ingested_at: '2026-07-10T00:00:00.000Z', status: 'current' as const, ...overrides,
});

test('wiki score is pure, bounded, and exposes deterministic components', async () => {
  const policy = await loadWikiTimeDecayPolicy();
  const first = scoreWikiPage(page(), 'graphiti setup', now, policy);
  const second = scoreWikiPage(page(), 'graphiti setup', now, policy);
  assert.deepEqual(first, second);
  assert.equal(first.score_details.policy_version, '1');
  assert.equal(first.score_details.coverage, 1);
  assert.equal(first.score_details.exact_phrase, 1);
  assert.ok(first.score >= 0 && first.score <= 1);
});

test('wiki freshness uses verified source metadata, not retrieval history', async () => {
  const policy = await loadWikiTimeDecayPolicy();
  const fresh = scoreWikiPage(page({ id: 'fresh', last_verified_at: '2026-07-19T00:00:00.000Z' }), 'graphiti', now, policy);
  const old = scoreWikiPage(page({ id: 'old', last_verified_at: '2025-01-01T00:00:00.000Z', retrieval_count: 999 }), 'graphiti', now, policy);
  assert.ok(fresh.score > old.score);
});

test('wiki current mode excludes stale and expired pages and uses stable ties', async () => {
  const policy = await loadWikiTimeDecayPolicy();
  const ranked = rankWikiPages([
    page({ id: 'b' }), page({ id: 'a' }),
    page({ id: 'stale', status: 'stale' }),
    page({ id: 'expired', valid_to: '2026-01-01T00:00:00.000Z' }),
  ], 'graphiti', now, policy, 'current');
  assert.deepEqual(ranked.map((entry) => entry.page.id), ['a', 'b']);
});

test('wiki current mode excludes unreviewed and disputed derived pages', async () => {
  const policy = await loadWikiTimeDecayPolicy();
  const pages = [
    page({ id: 'approved', kind: 'concept', review_state: 'approved', body: 'Graphiti evidence.' }),
    page({ id: 'unreviewed', kind: 'concept', review_state: 'unreviewed', body: 'Graphiti draft.' }),
    page({ id: 'disputed', kind: 'concept', review_state: 'disputed', body: 'Graphiti disputed.' })
  ];

  assert.deepEqual(rankWikiPages(pages, 'graphiti', now, policy, 'current').map((entry) => entry.page.id), ['approved']);
  assert.equal(rankWikiPages(pages, 'graphiti', now, policy, 'historical').length, 3);
});
