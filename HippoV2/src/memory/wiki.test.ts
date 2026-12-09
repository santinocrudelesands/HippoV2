import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { KnowledgeWikiStore } from './wiki.js';
import { resolveMemoryWorkspace } from './workspace.js';

test('knowledge wiki stores and searches source-backed pages separately from memories', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);
  await wiki.write({
    id: 'source_001',
    kind: 'source',
    title: 'Hippo Architecture',
    body: 'Canonical Markdown is the source of truth.',
    source_path: '/tmp/architecture.md',
    source_hash: 'abc123',
    ingested_at: '2026-07-16T12:00:00.000Z',
    status: 'current'
  });

  const results = await wiki.search('source of truth', { limit: 3 });
  assert.deepEqual(results.map((result) => result.id), ['source_001']);
  assert.equal(results[0]?.kind, 'source');
  assert.match(results[0]?.path ?? '', /wiki\/sources\//);
  assert.equal((await wiki.list()).length, 1);
  assert.equal(results[0]?.provenance_level, 'source_backed');
  assert.equal(results[0]?.review_state, 'approved');

  await rm(parent, { recursive: true, force: true });
});

test('derived wiki pages require evidence before approval and do not fake source metadata', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);

  await assert.rejects(wiki.write({
    id: 'concept_without_evidence', kind: 'concept', title: 'Unsafe', body: 'Uncited claim.',
    ingested_at: '2026-07-20T00:00:00.000Z', status: 'current', provenance_level: 'synthesized',
    review_state: 'approved', evidence_refs: []
  }), /evidence/i);

  const stored = await wiki.write({
    id: 'concept_with_evidence', kind: 'concept', title: 'Reviewed concept', body: 'Cited synthesis.',
    ingested_at: '2026-07-20T00:00:00.000Z', status: 'current', provenance_level: 'synthesized',
    review_state: 'approved', evidence_refs: ['source:source_001']
  });

  assert.equal(stored.source_path, undefined);
  assert.equal(stored.source_hash, undefined);
  assert.deepEqual(stored.related_page_ids, []);
  await rm(parent, { recursive: true, force: true });
});

test('Wiki IDs reject malformed Unicode before filename encoding', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-id-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);

  await assert.rejects(wiki.write({
    id: 'concept_\ud800', kind: 'concept', title: 'Invalid', body: 'Body',
    ingested_at: '2026-07-20T00:00:00.000Z', status: 'current'
  }), /Unicode/i);
  await rm(parent, { recursive: true, force: true });
});
