import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildWikiMaintenance } from './wiki-maintenance.js';
import { WikiPageProposalStore } from './wiki-proposals.js';
import { KnowledgeWikiStore } from './wiki.js';
import { resolveMemoryWorkspace } from './workspace.js';

test('wiki maintenance deterministically prioritizes errors and aged proposals', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-maintenance-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);
  await wiki.write({
    id: 'source_missing', kind: 'source', title: 'Missing', body: 'Body', source_path: join(parent, 'missing.md'),
    source_hash: 'hash', ingested_at: '2026-01-01T00:00:00.000Z', status: 'current'
  });
  const proposals = new WikiPageProposalStore(workspace);
  await proposals.create({
    id: 'wiki_proposal_old', page: {
      id: 'concept_old', kind: 'concept', title: 'Old', body: 'Draft', provenance_level: 'synthesized',
      evidence_refs: ['source:source_missing'], related_page_ids: []
    }, created_at: '2026-01-01T00:00:00.000Z', creator: 'test', review_state: 'unreviewed'
  });

  const result = await buildWikiMaintenance(wiki, proposals, { now: new Date('2026-07-20T00:00:00.000Z') });

  assert.equal(result.actions[0]?.code, 'missing_source');
  assert.ok(result.actions.some((action) => action.code === 'aged_wiki_proposal'));
  await rm(parent, { recursive: true, force: true });
});
