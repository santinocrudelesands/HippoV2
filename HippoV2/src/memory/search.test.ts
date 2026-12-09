import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { CanonicalMemoryMetadata } from './schema.js';
import { searchMarkdownMemories } from './search.js';
import { MarkdownMemoryStore } from './store.js';
import { resolveMemoryWorkspace } from './workspace.js';

function metadata(id: string, title: string, status: CanonicalMemoryMetadata['status'] = 'active'): CanonicalMemoryMetadata {
  return {
    id,
    title,
    scope: 'repo',
    project_id: 'hippo',
    visibility: 'private',
    memory_type: 'procedure',
    status,
    review_state: 'approved',
    confidence: 'strong',
    created_at: '2026-07-16T12:00:00.000Z',
    updated_at: '2026-07-16T12:00:00.000Z',
    source_refs: ['README.md'],
    backend_refs: { mem0: [], graphiti: { episode_ids: [], fact_ids: [] } },
    authority: 'graphiti', operation_state: 'completed', hippo_managed: true,
    supersedes: [],
    superseded_by: []
  };
}

test('lexical search ranks exact phrases and excludes inactive memories by default', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-search-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new MarkdownMemoryStore(workspace);
  await store.write({ metadata: metadata('m1', 'Hippo Test Command'), body: 'Run npm test from the HippoV2 directory.' });
  await store.write({ metadata: metadata('m2', 'Archived Hippo Test Command', 'archived'), body: 'Run npm test.' });
  await store.write({ metadata: { ...metadata('m3', 'Other project'), project_id: 'other' }, body: 'Run npm test from another project.' });

  const results = await searchMarkdownMemories(store, 'run npm test', { scope: 'repo', projectId: 'hippo', limit: 5 });

  assert.deepEqual(results.map((result) => result.id), ['m1']);
  assert.equal(results[0]?.match, 'lexical');
  assert.match(results[0]?.snippet ?? '', /Run npm test/);
  assert.ok((results[0]?.score ?? 0) > 0);

  await rm(parent, { recursive: true, force: true });
});

test('lexical debug timings are bounded metadata and never include query content', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-search-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new MarkdownMemoryStore(workspace);
  await store.write({ metadata: metadata('m1', 'First'), body: 'private searchable phrase' });
  const timings: unknown[] = [];
  await searchMarkdownMemories(store, 'private searchable phrase', {
    debug: { onTiming: (timing) => timings.push(timing) }
  });
  assert.equal(timings.length, 1);
  assert.doesNotMatch(JSON.stringify(timings), /private searchable phrase/);
  assert.ok(Number((timings[0] as { duration_ms: number }).duration_ms) >= 0);
  await rm(parent, { recursive: true, force: true });
});

test('lexical search enforces a bounded result count', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-search-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new MarkdownMemoryStore(workspace);
  await store.write({ metadata: metadata('m1', 'First'), body: 'shared phrase' });
  await store.write({ metadata: metadata('m2', 'Second'), body: 'shared phrase' });

  assert.equal((await searchMarkdownMemories(store, 'shared phrase', { limit: 1 })).length, 1);
  await rm(parent, { recursive: true, force: true });
});
