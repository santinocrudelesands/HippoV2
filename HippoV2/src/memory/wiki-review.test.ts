import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AuditLog } from './audit.js';
import { WikiPageProposalStore } from './wiki-proposals.js';
import { WikiReviewService } from './wiki-review.js';
import { KnowledgeWikiStore } from './wiki.js';
import { resolveMemoryWorkspace } from './workspace.js';

test('wiki drafts remain inactive until confirmed evidence-backed approval', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-review-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);
  await wiki.write({
    id: 'source_1', kind: 'source', title: 'Source', body: 'Evidence.', source_path: join(parent, 'source.md'),
    source_hash: 'hash', ingested_at: '2026-07-20T00:00:00.000Z', status: 'current'
  });
  const service = new WikiReviewService(
    wiki, new WikiPageProposalStore(workspace), new AuditLog(workspace, () => '2026-07-20T01:00:00.000Z'),
    { now: () => '2026-07-20T01:00:00.000Z', createId: () => 'wiki_proposal_1' }
  );

  const proposed = await service.propose({
    page_id: 'concept_1', kind: 'concept', title: 'Concept', body: 'Evidence-backed synthesis.',
    provenance_level: 'synthesized', evidence_refs: ['source:source_1'], creator: 'explicit:user'
  });

  assert.equal(proposed.proposal.review_state, 'unreviewed');
  assert.equal(await wiki.read('concept_1'), undefined);
  await assert.rejects(service.review({ proposal_id: proposed.proposal.id, action: 'approve', confirmed: false }), /confirmation/i);
  const approved = await service.review({ proposal_id: proposed.proposal.id, action: 'approve', confirmed: true });
  const page = await wiki.read('concept_1');

  assert.equal(approved.proposal.review_state, 'approved');
  assert.equal(page?.review_state, 'approved');
  assert.deepEqual(page?.evidence_refs, ['source:source_1']);
  const events = await new AuditLog(workspace).list();
  assert.ok(events.some((event) => event.event === 'wiki_proposal_created'));
  assert.ok(events.some((event) => event.event === 'wiki_page_published'));
  await rm(parent, { recursive: true, force: true });
});

test('wiki proposal rejects missing local evidence', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-review-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const service = new WikiReviewService(new KnowledgeWikiStore(workspace), new WikiPageProposalStore(workspace), new AuditLog(workspace));

  await assert.rejects(service.propose({
    page_id: 'concept_1', kind: 'concept', title: 'Concept', body: 'Unsupported synthesis.',
    provenance_level: 'synthesized', evidence_refs: ['source:missing'], creator: 'explicit:user'
  }), /evidence/i);
  await rm(parent, { recursive: true, force: true });
});

test('Wiki proposals verify local memory evidence when a ledger resolver is configured', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-review-memory-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const service = new WikiReviewService(
    new KnowledgeWikiStore(workspace), new WikiPageProposalStore(workspace), new AuditLog(workspace),
    { createId: () => 'wiki_proposal_memory', memoryExists: async (id) => id === 'memory_1' }
  );

  await assert.rejects(service.propose({
    page_id: 'concept_missing_memory', kind: 'concept', title: 'Missing', body: 'Body',
    provenance_level: 'synthesized', evidence_refs: ['memory:missing'], creator: 'test'
  }), /evidence/i);
  const result = await service.propose({
    page_id: 'concept_memory', kind: 'concept', title: 'Memory', body: 'Body',
    provenance_level: 'synthesized', evidence_refs: ['memory:memory_1'], creator: 'test'
  });
  assert.equal(result.evidence_validation[0]?.status, 'verified');
  await rm(parent, { recursive: true, force: true });
});

test('Wiki proposals reject inactive Wiki evidence', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-review-inactive-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);
  await wiki.write({
    id: 'concept_unreviewed', kind: 'concept', title: 'Inactive', body: 'Body',
    ingested_at: '2026-07-20T00:00:00.000Z', status: 'current', review_state: 'unreviewed',
    provenance_level: 'synthesized', evidence_refs: ['graphiti:fact:one']
  });
  const service = new WikiReviewService(wiki, new WikiPageProposalStore(workspace), new AuditLog(workspace));

  await assert.rejects(service.propose({
    page_id: 'concept_laundered', kind: 'concept', title: 'Laundered', body: 'Body',
    provenance_level: 'synthesized', evidence_refs: ['wiki:concept_unreviewed'], creator: 'test'
  }), /active approved evidence/i);
  await rm(parent, { recursive: true, force: true });
});

test('completed Wiki mutations report audit warnings instead of false write failures', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-review-audit-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);
  const proposals = new WikiPageProposalStore(workspace);
  class FailingAuditLog extends AuditLog {
    override async append(): Promise<never> { throw new Error('audit unavailable'); }
  }
  const service = new WikiReviewService(wiki, proposals, new FailingAuditLog(workspace), {
    now: () => '2026-07-20T12:00:00.000Z', createId: () => 'wiki_proposal_audit'
  });
  const result = await service.propose({
    page_id: 'concept_audit', kind: 'concept', title: 'Audit', body: 'Body',
    provenance_level: 'synthesized', evidence_refs: ['graphiti:fact:one'], creator: 'test'
  });

  assert.match(result.audit_warning ?? '', /audit unavailable/);
  assert.equal((await proposals.read('wiki_proposal_audit')).review_state, 'unreviewed');
  await rm(parent, { recursive: true, force: true });
});

test('Wiki approval keeps a staged page inactive and supports retry when proposal publication fails', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-review-retry-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  class FailingOnceProposalStore extends WikiPageProposalStore {
    private fail = true;
    override async update(input: Parameters<WikiPageProposalStore['update']>[0]) {
      if (this.fail) { this.fail = false; throw new Error('proposal update unavailable'); }
      return super.update(input);
    }
  }
  const proposals = new FailingOnceProposalStore(workspace);
  const wiki = new KnowledgeWikiStore(workspace);
  const service = new WikiReviewService(wiki, proposals, new AuditLog(workspace), {
    now: () => '2026-07-20T12:00:00.000Z', createId: () => 'wiki_proposal_retry'
  });
  await service.propose({
    page_id: 'concept_retry', kind: 'concept', title: 'Retry', body: 'Inactive until complete.',
    provenance_level: 'synthesized', evidence_refs: ['graphiti:fact:retry'], creator: 'test'
  });

  await assert.rejects(service.review({ proposal_id: 'wiki_proposal_retry', action: 'approve', confirmed: true }), /proposal update/);
  assert.equal((await wiki.read('concept_retry'))?.review_state, 'unreviewed');
  assert.deepEqual(await wiki.search('Inactive until complete'), []);

  const retried = await service.review({ proposal_id: 'wiki_proposal_retry', action: 'approve', confirmed: true });
  assert.equal(retried.page?.review_state, 'approved');
  assert.equal((await wiki.search('Inactive until complete'))[0]?.id, 'concept_retry');
  await rm(parent, { recursive: true, force: true });
});

test('concurrent Wiki reviews serialize proposal and page lifecycle state', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-review-concurrent-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const wiki = new KnowledgeWikiStore(workspace);
  const proposals = new WikiPageProposalStore(workspace);
  const service = new WikiReviewService(wiki, proposals, new AuditLog(workspace), {
    createId: () => 'wiki_proposal_concurrent'
  });
  await service.propose({
    page_id: 'concept_concurrent', kind: 'concept', title: 'Concurrent', body: 'Body',
    provenance_level: 'synthesized', evidence_refs: ['graphiti:fact:one'], creator: 'test'
  });

  const results = await Promise.allSettled([
    service.review({ proposal_id: 'wiki_proposal_concurrent', action: 'approve', confirmed: true }),
    service.review({ proposal_id: 'wiki_proposal_concurrent', action: 'reject', confirmed: true })
  ]);
  const proposal = await proposals.read('wiki_proposal_concurrent');
  const page = await wiki.read('concept_concurrent');

  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  // Either action may acquire the lock first; only the winner may change the proposal.
  assert.ok(proposal.review_state === 'approved' || proposal.review_state === 'rejected');
  assert.equal(page?.review_state, proposal.review_state === 'approved' ? 'approved' : undefined);
  await rm(parent, { recursive: true, force: true });
});
