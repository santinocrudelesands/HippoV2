import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inspectWikiSource } from './wiki-source.js';

test('wiki source inspection returns deterministic metadata and optional content', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-source-'));
  const source = join(parent, 'source.md');
  await writeFile(source, '# Source\n\nVerified content.', 'utf8');

  const metadata = await inspectWikiSource(source);
  const withContent = await inspectWikiSource(source, { includeContent: true });

  assert.equal(metadata.path, source);
  assert.equal(metadata.extension, '.md');
  assert.equal(metadata.content, undefined);
  assert.equal(metadata.source_hash.length, 64);
  assert.equal(withContent.content, '# Source\n\nVerified content.');
  await rm(parent, { recursive: true, force: true });
});

test('wiki source inspection applies the ingestion safety policy', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-source-'));
  const unsupported = join(parent, 'source.json');
  const secret = join(parent, 'secret.txt');
  const target = join(parent, 'target.md');
  const link = join(parent, 'link.md');
  await writeFile(unsupported, '{}', 'utf8');
  await writeFile(secret, 'api_key=abcdefghijklmnop', 'utf8');
  await writeFile(target, 'safe', 'utf8');
  await symlink(target, link);

  await assert.rejects(inspectWikiSource(unsupported), /allowlisted/i);
  await assert.rejects(inspectWikiSource(secret), /secret/i);
  await assert.rejects(inspectWikiSource(link), /regular file/i);
  await rm(parent, { recursive: true, force: true });
});
