import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AuditLog } from './audit.js';
import { ingestSource } from './ingest.js';
import { KnowledgeWikiStore } from './wiki.js';
import { resolveMemoryWorkspace } from './workspace.js';

test('safe Markdown ingestion is idempotent and creates searchable knowledge only', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-ingest-'));
  const source = join(parent, 'architecture.md');
  await writeFile(source, '# Architecture\n\nMarkdown is canonical.', 'utf8');
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);

  const first = await ingestSource(source, wiki, { now: () => '2026-07-16T12:00:00.000Z' });
  const second = await ingestSource(source, wiki, { now: () => '2026-07-16T13:00:00.000Z' });

  assert.equal(first.status, 'ingested');
  assert.equal(second.status, 'unchanged');
  assert.equal((await wiki.search('Markdown is canonical')).length, 1);
  await rm(parent, { recursive: true, force: true });
});

test('ingestion rejects secret-looking content before creating knowledge', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-ingest-'));
  const source = join(parent, 'secret.md');
  await writeFile(source, 'token: ghp_abcdefghijklmnopqrstuvwxyz1234567890', 'utf8');
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);

  await assert.rejects(ingestSource(source, wiki), /secret/i);
  assert.deepEqual(await wiki.list(), []);
  await rm(parent, { recursive: true, force: true });
});

test('ingestion records Wiki lifecycle events without source content', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-ingest-audit-'));
  const source = join(parent, 'source.md');
  await writeFile(source, 'Audited source body.', 'utf8');
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const audit = new AuditLog(workspace, () => '2026-07-20T12:00:00.000Z');

  await ingestSource(source, new KnowledgeWikiStore(workspace), { audit });
  const events = await audit.list();

  assert.equal(events[0]?.event, 'wiki_source_ingested');
  assert.ok(!JSON.stringify(events).includes('Audited source body'));
  await rm(parent, { recursive: true, force: true });
});
