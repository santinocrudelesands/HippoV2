import type { AuditEvent, AuditLog } from './audit.js';
import type { WikiPageProposalInput, WikiPageProposalStore } from './wiki-proposals.js';
import type { KnowledgePage, KnowledgeWikiStore } from './wiki.js';

export type ProposeWikiPageInput = {
  page_id: string;
  kind: Exclude<KnowledgePage['kind'], 'source'>;
  title: string;
  body: string;
  provenance_level: 'authority_backed' | 'synthesized' | 'unverified';
  evidence_refs: string[];
  related_page_ids?: string[];
  subject_key?: string;
  creator: string;
};

export type ReviewWikiPageInput = {
  proposal_id: string;
  action: 'approve' | 'reject' | 'dispute';
  confirmed: boolean;
  review_notes?: string;
};

type EvidenceValidation = { ref: string; status: 'verified' | 'uncheckable' };

export class WikiReviewService {
  private static readonly heldLocks = new Set<string>();
  private static readonly lockWaiters = new Map<string, Array<() => void>>();
  private readonly now: () => string;
  private readonly createId: () => string;
  private readonly memoryExists?: (id: string) => Promise<boolean>;

  constructor(
    private readonly wiki: KnowledgeWikiStore,
    private readonly proposals: WikiPageProposalStore,
    private readonly audit: AuditLog,
    options: { now?: () => string; createId?: () => string; memoryExists?: (id: string) => Promise<boolean> } = {}
  ) {
    this.now = options.now ?? (() => new Date().toISOString());
    this.createId = options.createId ?? (() => `wiki_proposal_${crypto.randomUUID()}`);
    this.memoryExists = options.memoryExists;
  }

  private async validateEvidence(refs: string[]): Promise<EvidenceValidation[]> {
    if (refs.length === 0) throw new Error('Wiki page proposals require evidence references.');
    const results: EvidenceValidation[] = [];
    for (const ref of refs) {
      const separator = ref.indexOf(':');
      if (separator < 1 || separator === ref.length - 1) throw new Error(`Invalid evidence reference: ${ref}`);
      const kind = ref.slice(0, separator);
      const id = ref.slice(separator + 1);
      if (kind === 'source' || kind === 'wiki') {
        const page = await this.wiki.read(id);
        if (!page || (kind === 'source' && page.kind !== 'source')) throw new Error(`Local evidence does not exist: ${ref}`);
        const now = Date.parse(this.now());
        const active = page.status === 'current' && !page.superseded_by && page.review_state === 'approved'
          && (!page.valid_from || Date.parse(page.valid_from) <= now)
          && (!page.valid_to || Date.parse(page.valid_to) >= now);
        if (!active) throw new Error(`Wiki reference is not active approved evidence: ${ref}`);
        results.push({ ref, status: 'verified' });
      } else if (kind === 'memory' && this.memoryExists) {
        if (!(await this.memoryExists(id))) throw new Error(`Local evidence does not exist: ${ref}`);
        results.push({ ref, status: 'verified' });
      } else if (kind === 'graphiti' || kind === 'mem0' || kind === 'memory') {
        results.push({ ref, status: 'uncheckable' });
      } else throw new Error(`Unsupported evidence reference: ${ref}`);
    }
    return results;
  }

  private async appendAudit(event: AuditEvent): Promise<string | undefined> {
    try {
      await this.audit.append(event);
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message.slice(0, 240) : 'Audit append failed.';
    }
  }

  private static async acquireLock(key: string): Promise<void> {
    if (!this.heldLocks.has(key)) { this.heldLocks.add(key); return; }
    await new Promise<void>((resolve) => {
      const waiters = this.lockWaiters.get(key) ?? [];
      waiters.push(resolve);
      this.lockWaiters.set(key, waiters);
    });
  }

  private static releaseLock(key: string): void {
    const waiters = this.lockWaiters.get(key);
    const next = waiters?.shift();
    if (next) {
      if (waiters?.length === 0) this.lockWaiters.delete(key);
      next();
      return;
    }
    this.heldLocks.delete(key);
  }

  private async withLocks<T>(keys: string[], operation: () => Promise<T>): Promise<T> {
    const ordered = [...new Set(keys)].sort();
    for (const key of ordered) await WikiReviewService.acquireLock(key);
    try { return await operation(); }
    finally { for (const key of ordered.reverse()) WikiReviewService.releaseLock(key); }
  }

  async propose(input: ProposeWikiPageInput) {
    return this.withLocks([`wiki-target:${input.page_id}`], () => this.proposeLocked(input));
  }

  private async proposeLocked(input: ProposeWikiPageInput) {
    const existing = await this.wiki.read(input.page_id);
    if (existing) throw new Error(`Wiki page already exists: ${input.page_id}`);
    const duplicate = (await this.proposals.list()).find((proposal) => proposal.page.id === input.page_id && proposal.review_state === 'unreviewed');
    if (duplicate) throw new Error(`An unreviewed Wiki proposal already targets ${input.page_id}.`);
    const evidence_validation = await this.validateEvidence(input.evidence_refs);
    const proposalInput: WikiPageProposalInput = {
      id: this.createId(),
      page: {
        id: input.page_id, kind: input.kind, title: input.title, body: input.body,
        provenance_level: input.provenance_level, evidence_refs: input.evidence_refs,
        related_page_ids: input.related_page_ids ?? [], ...(input.subject_key ? { subject_key: input.subject_key } : {})
      },
      created_at: this.now(), creator: input.creator, review_state: 'unreviewed'
    };
    const proposal = await this.proposals.create(proposalInput);
    const audit_warning = await this.appendAudit({
      event: 'wiki_proposal_created', proposal_id: proposal.id, page_id: proposal.page.id, status: 'needs_review'
    });
    return { proposal, evidence_validation, ...(audit_warning ? { audit_warning } : {}) };
  }

  async review(input: ReviewWikiPageInput) {
    if (!input.confirmed) throw new Error('Wiki proposal review requires explicit confirmation.');
    const proposal = await this.proposals.read(input.proposal_id);
    return this.withLocks(
      [`wiki-proposal:${input.proposal_id}`, `wiki-target:${proposal.page.id}`],
      () => this.reviewLocked(input)
    );
  }

  private async reviewLocked(input: ReviewWikiPageInput) {
    if (!input.confirmed) throw new Error('Wiki proposal review requires explicit confirmation.');
    const proposal = await this.proposals.read(input.proposal_id);
    const timestamp = this.now();
    if (input.action === 'approve') {
      const evidence_validation = await this.validateEvidence(proposal.page.evidence_refs);
      const existing = await this.wiki.read(proposal.page.id);
      const matchesDraft = existing
        && existing.kind === proposal.page.kind
        && existing.title === proposal.page.title
        && existing.body === proposal.page.body
        && existing.provenance_level === proposal.page.provenance_level
        && JSON.stringify(existing.evidence_refs) === JSON.stringify(proposal.page.evidence_refs)
        && JSON.stringify(existing.related_page_ids) === JSON.stringify(proposal.page.related_page_ids)
        && existing.subject_key === proposal.page.subject_key;
      if (existing && !matchesDraft) throw new Error(`Wiki page already exists: ${proposal.page.id}`);
      if (proposal.review_state === 'approved' && existing?.review_state === 'approved') {
        return { proposal, page: existing, evidence_validation, already_completed: true };
      }
      if (proposal.review_state !== 'unreviewed' && proposal.review_state !== 'approved') {
        throw new Error(`Wiki proposal is already ${proposal.review_state}.`);
      }
      if (existing && existing.review_state !== 'unreviewed') {
        throw new Error(`Wiki page is already ${existing.review_state}: ${proposal.page.id}`);
      }
      if (!existing) await this.wiki.write({
        ...proposal.page, ingested_at: timestamp, last_verified_at: timestamp, status: 'current', review_state: 'unreviewed'
      });
      const updated = proposal.review_state === 'approved' ? proposal : await this.proposals.update({
        id: proposal.id, page: proposal.page, created_at: proposal.created_at, creator: proposal.creator,
        review_state: 'approved', reviewed_at: timestamp,
        ...(input.review_notes ? { review_notes: input.review_notes } : {})
      });
      const page = await this.wiki.write({
        ...proposal.page, ingested_at: timestamp, last_verified_at: timestamp, status: 'current', review_state: 'approved'
      });
      const auditWarnings: string[] = [];
      for (const event of [
        { event: 'wiki_page_published', proposal_id: proposal.id, page_id: page.id, status: 'approved' },
        { event: 'wiki_proposal_approved', proposal_id: proposal.id, page_id: page.id, status: 'approved' }
      ] satisfies AuditEvent[]) {
        const warning = await this.appendAudit(event);
        if (warning) auditWarnings.push(warning);
      }
      return {
        proposal: updated, page, evidence_validation,
        ...(auditWarnings.length > 0 ? { audit_warning: auditWarnings.join('; ') } : {})
      };
    }
    if (proposal.review_state !== 'unreviewed') throw new Error(`Wiki proposal is already ${proposal.review_state}.`);
    const review_state = input.action === 'reject' ? 'rejected' as const : 'disputed' as const;
    const updated = await this.proposals.update({
      id: proposal.id, page: proposal.page, created_at: proposal.created_at, creator: proposal.creator,
      review_state, reviewed_at: timestamp, ...(input.review_notes ? { review_notes: input.review_notes } : {})
    });
    const audit_warning = await this.appendAudit({
      event: input.action === 'reject' ? 'wiki_proposal_rejected' : 'wiki_proposal_disputed',
      proposal_id: proposal.id, page_id: proposal.page.id, status: review_state,
      ...(input.review_notes ? { reason: input.review_notes.slice(0, 240) } : {})
    });
    return { proposal: updated, ...(audit_warning ? { audit_warning } : {}) };
  }
}
