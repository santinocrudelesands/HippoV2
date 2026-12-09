import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ingestSource } from './ingest.js';
import { inspectWikiSources, lintWiki } from './wiki-inspection.js';
import { KnowledgeWikiStore } from './wiki.js';
import { resolveMemoryWorkspace } from './workspace.js';

test('wiki source status detects current, changed, and missing sources without rewriting pages', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-inspection-'));
  const source = join(parent, 'source.md');
  await writeFile(source, 'original', 'utf8');
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);
  const ingested = await ingestSource(source, wiki, { now: () => '2026-07-20T00:00:00.000Z' });

  const current = await inspectWikiSources(wiki);
  await writeFile(source, 'changed', 'utf8');
  const changed = await inspectWikiSources(wiki, ingested.page.id);
  await rm(source);
  const missing = await inspectWikiSources(wiki, ingested.page.id);
  const stored = await wiki.read(ingested.page.id);

  assert.equal(current.results[0]?.status, 'current');
  assert.equal(changed.results[0]?.status, 'changed_on_disk');
  assert.equal(missing.results[0]?.status, 'missing_source');
  assert.equal(stored?.last_verified_at, '2026-07-20T00:00:00.000Z');
  await rm(parent, { recursive: true, force: true });
});

test('wiki lint reports malformed pages and duplicate source hashes without aborting', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-lint-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);
  const page = {
    kind: 'source' as const, title: 'Source', body: 'Body', source_path: join(parent, 'missing.md'),
    source_hash: 'duplicate', ingested_at: '2026-07-20T00:00:00.000Z', status: 'current' as const
  };
  await wiki.write({ ...page, id: 'source_a' });
  await wiki.write({ ...page, id: 'source_b' });
  await wiki.write({
    id: 'concept_a', kind: 'concept', title: 'Concept', body: 'Cited body.',
    ingested_at: '2026-07-20T00:00:00.000Z', status: 'current', provenance_level: 'synthesized',
    review_state: 'approved', evidence_refs: ['source:source_a'], related_page_ids: ['missing_page']
  });
  await wiki.write({
    id: 'concept_staged', kind: 'concept', title: 'Staged', body: 'Inactive body.',
    ingested_at: '2026-07-20T00:00:00.000Z', status: 'current', provenance_level: 'synthesized',
    evidence_refs: ['source:source_a'], review_state: 'unreviewed'
  });
  await writeFile(join(workspace.concepts, 'broken.md'), '# missing frontmatter', 'utf8');

  const lint = await lintWiki(wiki, { now: new Date('2026-07-21T00:00:00.000Z') });

  assert.ok(lint.findings.some((finding) => finding.code === 'malformed_page'));
  assert.ok(lint.findings.some((finding) => finding.code === 'duplicate_source_hash'));
  assert.ok(lint.findings.some((finding) => finding.code === 'missing_source'));
  assert.ok(lint.findings.some((finding) => finding.code === 'missing_related_page'));
  assert.ok(lint.findings.some((finding) => finding.code === 'unreviewed_derived_page'));
  assert.equal(lint.summary.error, 3);
  assert.ok(lint.summary.warning >= 3);
  assert.equal(lint.truncated, false);
  await rm(parent, { recursive: true, force: true });
});
