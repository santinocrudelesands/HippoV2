import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AuditLog } from './audit.js';
import { buildWikiCatalog } from './wiki-catalog.js';
import { previewWikiIndex, rebuildWikiIndex } from './wiki-index.js';
import { KnowledgeWikiStore } from './wiki.js';
import { resolveMemoryWorkspace } from './workspace.js';

test('wiki catalog remains useful when one page is malformed', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-catalog-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);
  await wiki.write({
    id: 'source_1', kind: 'source', title: 'Source title', body: 'A deterministic source body.',
    source_path: join(parent, 'source.md'), source_hash: 'hash', ingested_at: '2026-07-20T00:00:00.000Z', status: 'current'
  });
  await writeFile(join(workspace.concepts, 'broken.md'), 'broken', 'utf8');

  const catalog = await buildWikiCatalog(wiki, { memory_count: 2, memory_proposal_count: 3, wiki_proposal_count: 4 });

  assert.equal(catalog.counts.source, 1);
  assert.equal(catalog.malformed_count, 1);
  assert.deepEqual(catalog.ledger, { memories: 2, memory_proposals: 3, wiki_proposals: 4 });
  assert.deepEqual(catalog.pages.map((page) => page.id), ['source_1']);
  await rm(parent, { recursive: true, force: true });
});

test('wiki index preview is read-only and confirmed rebuild writes a private derived projection', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-index-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);
  await wiki.write({
    id: 'source_1', kind: 'source', title: 'Source title', body: 'Body', source_path: join(parent, 'source.md'),
    source_hash: 'hash', ingested_at: '2026-07-20T00:00:00.000Z', status: 'current'
  });

  const preview = await previewWikiIndex(wiki, { now: () => '2026-07-20T12:00:00.000Z' });
  await assert.rejects(readFile(workspace.wikiIndex, 'utf8'));
  await assert.rejects(rebuildWikiIndex(wiki, workspace, false), /confirmation/i);
  const audit = new AuditLog(workspace, () => '2026-07-20T12:00:00.000Z');
  const rebuilt = await rebuildWikiIndex(wiki, workspace, true, { now: () => '2026-07-20T12:00:00.000Z', audit });

  assert.match(preview.markdown, /Derived projection/);
  assert.match(preview.markdown, /\(sources\//);
  assert.equal(await readFile(workspace.wikiIndex, 'utf8'), rebuilt.markdown);
  assert.equal((await stat(workspace.wikiIndex)).mode & 0o777, 0o600);
  assert.equal((await audit.list())[0]?.event, 'wiki_index_rebuilt');
  await rm(parent, { recursive: true, force: true });
});
