import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { WikiPageProposalStore } from './wiki-proposals.js';
import { resolveMemoryWorkspace } from './workspace.js';

const proposal = {
  id: 'wiki_proposal_1',
  page: {
    id: 'concept_graphiti', kind: 'concept' as const, title: 'Graphiti', body: 'Reviewed summary.',
    provenance_level: 'synthesized' as const, evidence_refs: ['source:source_1'], related_page_ids: []
  },
  created_at: '2026-07-20T00:00:00.000Z', creator: 'explicit:user', review_state: 'unreviewed' as const
};

test('wiki page proposals are stored separately and created only once', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-proposals-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const store = new WikiPageProposalStore(workspace);

  const stored = await store.create(proposal);

  assert.match(stored.path, /wiki\/inbox\/wiki-pages/);
  assert.equal((await store.list()).length, 1);
  await assert.rejects(store.create(proposal), /already exists/i);
  await rm(parent, { recursive: true, force: true });
});
