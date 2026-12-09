import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import type { CanonicalMemoryMetadata } from './schema.js';
import { MarkdownMemoryStore } from './store.js';
import { initializeMemoryWorkspace, resolveMemoryWorkspace } from './workspace.js';

function metadata(overrides: Partial<CanonicalMemoryMetadata> = {}): CanonicalMemoryMetadata {
  return {
    id: 'mem_20260716_001',
    title: 'Hippo Test Command',
    scope: 'repo',
    project_id: 'hippo',
    visibility: 'private',
    memory_type: 'procedure',
    status: 'active',
    review_state: 'approved',
    confidence: 'strong',
    created_at: '2026-07-16T12:00:00.000Z',
    updated_at: '2026-07-16T12:00:00.000Z',
    source_refs: ['README.md'],
    backend_refs: { mem0: [], graphiti: { episode_ids: [], fact_ids: [] } },
    authority: 'graphiti', operation_state: 'completed', hippo_managed: true,
    supersedes: [],
    superseded_by: [],
    ...overrides
  };
}

async function temporaryStore() {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-store-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  await initializeMemoryWorkspace(workspace);
  return { parent, workspace, store: new MarkdownMemoryStore(workspace) };
}

test('Markdown memory store writes and reads an equivalent canonical record', async () => {
  const { parent, store } = await temporaryStore();
  const record = { metadata: metadata(), body: '# Hippo Test Command\n\nRun `npm test` from `hippo/`.' };

  const written = await store.write(record);
  const loaded = await store.readById(record.metadata.id);

  assert.match(written.path, /wiki\/memories\/[A-Za-z0-9_-]+\.md$/);
  assert.equal((await stat(dirname(written.path))).mode & 0o777, 0o700);
  assert.equal((await stat(written.path)).mode & 0o777, 0o600);
  assert.deepEqual(loaded, { ...record, path: written.path });

  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store lists records by scope and project', async () => {
  const { parent, store } = await temporaryStore();
  await store.write({ metadata: metadata(), body: 'Hippo procedure.' });
  await store.write({
    metadata: metadata({ id: 'mem_20260716_002', title: 'Other Repo Procedure', project_id: 'other' }),
    body: 'Other procedure.'
  });
  await store.write({
    metadata: metadata({ id: 'mem_20260716_003', title: 'Global Preference', scope: 'global', project_id: undefined, memory_type: 'preference' }),
    body: 'User prefers concise answers.'
  });

  const records = await store.list({ scope: 'repo', projectId: 'hippo' });

  assert.deepEqual(records.map((record) => record.metadata.id), ['mem_20260716_001']);
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store disambiguates equal titles with stable IDs', async () => {
  const { parent, store } = await temporaryStore();
  const first = await store.write({ metadata: metadata(), body: 'First.' });
  const second = await store.write({ metadata: metadata({ id: 'mem_20260716_002' }), body: 'Second.' });

  assert.notEqual(first.path, second.path);
  assert.match(second.path, /[A-Za-z0-9_-]+\.md$/);
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store refuses to overwrite an existing ID', async () => {
  const { parent, store } = await temporaryStore();
  const record = { metadata: metadata(), body: 'Original.' };
  await store.write(record);

  await assert.rejects(
    store.write({ metadata: metadata({ title: 'Renamed Hippo Test Command' }), body: 'Replacement.' }),
    /already exists/
  );
  assert.equal((await store.readById(record.metadata.id)).body, 'Original.');
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store filters by memory type and status', async () => {
  const { parent, store } = await temporaryStore();
  await store.write({ metadata: metadata(), body: 'Active procedure.' });
  await store.write({
    metadata: metadata({ id: 'mem_20260716_002', title: 'Archived Procedure', status: 'archived' }),
    body: 'Archived procedure.'
  });

  const records = await store.list({ memoryType: 'procedure', status: 'active' });

  assert.deepEqual(records.map((record) => record.metadata.id), ['mem_20260716_001']);
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store reports malformed frontmatter clearly', async () => {
  const { parent, workspace, store } = await temporaryStore();
  await writeFile(join(workspace.memories, 'invalid.md'), '# Missing frontmatter\n', 'utf8');

  await assert.rejects(store.list(), /Invalid canonical memory frontmatter/);
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store preserves trailing body whitespace exactly', async () => {
  const { parent, store } = await temporaryStore();
  const body = '# Exact Body\n\nTrailing spaces stay.  \n\n';

  await store.write({ metadata: metadata(), body });

  assert.equal((await store.readById('mem_20260716_001')).body, body);
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store atomically permits only one concurrent write per ID', async () => {
  const { parent, workspace, store } = await temporaryStore();

  const results = await Promise.allSettled([
    store.write({ metadata: metadata({ title: 'First Concurrent Title' }), body: 'First.' }),
    store.write({ metadata: metadata({ title: 'Second Concurrent Title' }), body: 'Second.' })
  ]);

  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal((await store.list()).length, 1);
  assert.deepEqual((await readdir(workspace.memories)).filter((name) => name.endsWith('.tmp')), []);
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store maps distinct IDs to distinct filenames without loss', async () => {
  const { parent, store } = await temporaryStore();
  const first = await store.write({ metadata: metadata({ id: 'mem/a' }), body: 'Slash ID.' });
  const second = await store.write({ metadata: metadata({ id: 'mem?a' }), body: 'Question ID.' });

  assert.notEqual(first.path, second.path);
  assert.equal((await store.readById('mem/a')).body, 'Slash ID.');
  assert.equal((await store.readById('mem?a')).body, 'Question ID.');
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store syncs publication and ignores cleanup failure after commit', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-store-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  await initializeMemoryWorkspace(workspace);
  let syncedDirectory: string | undefined;
  const store = new MarkdownMemoryStore(workspace, {
    syncDirectory: async (path) => { syncedDirectory = path; },
    removeTemporaryFile: async () => { throw new Error('simulated cleanup failure'); }
  });

  const written = await store.write({ metadata: metadata(), body: 'Committed.' });

  assert.equal(syncedDirectory, workspace.memories);
  assert.equal((await store.readById('mem_20260716_001')).path, written.path);
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store rolls back publication when directory sync fails', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-store-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  await initializeMemoryWorkspace(workspace);
  const store = new MarkdownMemoryStore(workspace, {
    syncDirectory: async () => { throw new Error('simulated sync failure'); }
  });

  await assert.rejects(
    store.write({ metadata: metadata(), body: 'Not durable.' }),
    /rollback could not be synced/
  );
  await assert.rejects(store.readById('mem_20260716_001'), /not found/);
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store rejects a symlinked memories directory', async () => {
  const { parent, workspace, store } = await temporaryStore();
  const outside = join(parent, 'outside');
  await mkdir(outside, { mode: 0o755 });
  await rm(workspace.memories, { recursive: true });
  await symlink(outside, workspace.memories, 'dir');

  await assert.rejects(
    store.write({ metadata: metadata(), body: 'Must stay inside.' }),
    /symbolic link/
  );
  assert.deepEqual(await readdir(outside), []);
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store writes maximum-length accepted IDs', async () => {
  const { parent, store } = await temporaryStore();
  const asciiId = 'a'.repeat(180);
  const multibyteId = '🦛'.repeat(45);
  assert.equal(Buffer.byteLength(asciiId, 'utf8'), 180);
  assert.equal(Buffer.byteLength(multibyteId, 'utf8'), 180);

  await store.write({ metadata: metadata({ id: asciiId }), body: 'ASCII boundary.' });
  await store.write({ metadata: metadata({ id: multibyteId }), body: 'Unicode boundary.' });
  assert.equal((await store.readById(asciiId)).body, 'ASCII boundary.');
  assert.equal((await store.readById(multibyteId)).body, 'Unicode boundary.');
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store durably commits when rollback unlink fails', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-store-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  await initializeMemoryWorkspace(workspace);
  let syncCalls = 0;
  const store = new MarkdownMemoryStore(workspace, {
    syncDirectory: async () => {
      syncCalls += 1;
      if (syncCalls === 1) throw new Error('simulated initial sync failure');
    },
    removePublishedFile: async () => {
      const error = new Error('simulated unlink failure') as Error & { code: string };
      error.code = 'EACCES';
      throw error;
    }
  });

  const written = await store.write({ metadata: metadata(), body: 'Durably recovered.' });

  assert.equal(syncCalls, 2);
  assert.equal((await store.readById(written.metadata.id)).body, 'Durably recovered.');
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store rejects noncanonical record filenames', async () => {
  const { parent, workspace, store } = await temporaryStore();
  const written = await store.write({ metadata: metadata(), body: 'Canonical.' });
  await rename(written.path, join(workspace.memories, 'renamed.md'));

  await assert.rejects(store.list(), /Noncanonical memory path/);
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store rejects a symbolic link at a canonical record path', async () => {
  const { parent, store } = await temporaryStore();
  const written = await store.write({ metadata: metadata(), body: 'Canonical.' });
  const moved = join(parent, 'moved.md');
  await rename(written.path, moved);
  await symlink(moved, written.path, 'file');

  await assert.rejects(store.readById(written.metadata.id), /symbolic link/);
  await rm(parent, { recursive: true, force: true });
});

test('Markdown memory store preserves publication-state errors when cleanup also fails', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-store-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  await initializeMemoryWorkspace(workspace);
  const store = new MarkdownMemoryStore(workspace, {
    syncDirectory: async () => { throw new Error('simulated sync failure'); },
    removePublishedFile: async () => {
      const error = new Error('simulated rollback failure') as Error & { code: string };
      error.code = 'EACCES';
      throw error;
    },
    removeTemporaryFile: async () => { throw new Error('simulated cleanup failure'); }
  });

  await assert.rejects(
    store.write({ metadata: metadata(), body: 'Indeterminate.' }),
    /indeterminate/
  );
  await rm(parent, { recursive: true, force: true });
});
