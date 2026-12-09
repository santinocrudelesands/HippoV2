import { EventEmitter } from 'node:events';
import { safeFailure } from './errors.js';
import { AuditLog } from './audit.js';
import { ProposalStore } from './proposals.js';
import { buildRecallPlan, rankRecallCandidates, type RecallPlan } from './recall-ranking.js';
import type { RecallRankingPolicy } from './recall-ranking-policy.js';
import type { CanonicalMemoryMetadata } from './schema.js';
import { searchMarkdownMemories } from './search.js';
import { MarkdownMemoryStore, type StoredCanonicalMemoryRecord } from './store.js';
import { KnowledgeWikiStore, type KnowledgeSearchResult } from './wiki.js';
import type { WikiTimeDecayPolicy } from './wiki-policy.js';
import type { MemoryWorkspace } from './workspace.js';

export type ProjectionBackend = 'markdown' | 'mem0' | 'graphiti' | 'local_index';

export type MemoryClassification = {
  memory_type: CanonicalMemoryMetadata['memory_type'];
  confidence: CanonicalMemoryMetadata['confidence'];
  canonical_memory: string;
  title: string;
  target_backends: ProjectionBackend[];
  reason: string;
};

export interface MemoryClassifier {
  classify(content: string, context: RememberInput): Promise<MemoryClassification>;
}

export type PolicyResult = { decision: 'store' | 'skip' | 'ask' | 'reject'; reasons: string[] };
export interface MemoryPolicy {
  evaluate(input: RememberInput, classification: MemoryClassification): Promise<PolicyResult>;
}

export type BackendSearchResult = {
  id: string;
  canonical_id?: string;
  content: string;
  confidence?: CanonicalMemoryMetadata['confidence'];
  memory_type?: CanonicalMemoryMetadata['memory_type'];
  scope?: CanonicalMemoryMetadata['scope'];
  project_id?: string;
  score_details?: TemporalScoreDetails;
};

export type TemporalScoreDetails = {
  policy_version: string;
  graphiti_relevance: number;
  retention: number;
  final_score: number;
  age_days?: number;
  temporal_mode: 'current' | 'historical';
};

export interface Mem0Adapter {
  add(input: { canonical_id: string; content: string; metadata: CanonicalMemoryMetadata }): Promise<{ ids: string[] }>;
  search(query: string, context: RecallInput): Promise<BackendSearchResult[]>;
  delete?(ids: string[]): Promise<void>;
  exists?(ids: string[]): Promise<boolean[]>;
  health?(): Promise<{ ok: boolean; detail?: string }>;
}

export interface GraphitiAdapter {
  add(input: { canonical_id: string; content: string; metadata: CanonicalMemoryMetadata }): Promise<{ episode_ids: string[]; fact_ids: string[] }>;
  search(query: string, context: RecallInput): Promise<BackendSearchResult[]>;
  delete?(refs: { episode_ids: string[]; fact_ids: string[] }): Promise<void>;
  exists?(refs: { episode_ids: string[]; fact_ids: string[] }): Promise<{ episode_ids: boolean[]; fact_ids: boolean[] }>;
  health?(): Promise<{ ok: boolean; detail?: string }>;
}

export type MemoryBackendAdapters = { mem0?: Mem0Adapter; graphiti?: GraphitiAdapter };

export type RememberInput = {
  content: string;
  scope: CanonicalMemoryMetadata['scope'];
  project_id?: string;
  visibility?: CanonicalMemoryMetadata['visibility'];
  source_refs: string[];
  force?: boolean;
  review_approved?: boolean;
  /** Internal lifecycle linkage used by confirmed review graphs. */
  supersedes?: string[];
};

export type RememberResult = {
  status: 'stored' | 'stored_with_backend_errors' | 'skipped' | 'rejected' | 'needs_review' | 'duplicate';
  canonical_id?: string;
  path?: string;
  policy: PolicyResult;
  classification: MemoryClassification;
  backend_errors: Record<string, string>;
  duplicate_ids?: string[];
  proposal_id?: string;
};

export type RememberOperationState = {
  input: RememberInput;
  evaluation: { classification: MemoryClassification; policy: PolicyResult };
  canonical?: StoredCanonicalMemoryRecord;
  result?: RememberResult;
  projection_results: {
    mem0?: { ids: string[] };
    graphiti?: { episode_ids: string[]; fact_ids: string[] };
  };
  backend_errors: Record<string, string>;
};

export type RecallInput = {
  query: string;
  scope?: CanonicalMemoryMetadata['scope'];
  project_id?: string;
  include_knowledge?: boolean;
  include_ledger_fallback?: boolean;
  authorities?: Array<'mem0' | 'graphiti'>;
  max_sources?: number;
  max_characters?: number;
  temporal_mode?: 'current' | 'historical';
  max_knowledge_sources?: number;
  max_knowledge_characters?: number;
};

export type RecallSource = {
  backend: 'ledger' | 'mem0' | 'graphiti';
  authority: CanonicalMemoryMetadata['authority'];
  management: 'hippo_managed' | 'external_untracked';
  freshness: 'live' | 'stale_backup';
  id: string;
  canonical_id?: string;
  backend_reference?: string;
  content: string;
  path?: string;
  confidence?: CanonicalMemoryMetadata['confidence'];
  memory_type?: CanonicalMemoryMetadata['memory_type'];
  scope?: CanonicalMemoryMetadata['scope'];
  project_id?: string;
  match?: 'exact_phrase' | 'all_terms' | 'partial';
  why_selected: string;
  score_details?: TemporalScoreDetails;
};

export type RecallPacket = {
  memory_brief: string[];
  sources: RecallSource[];
  knowledge_context: Array<{
    id: string; title: string; path: string; snippet: string; kind: string; status: string;
    source_path?: string; source_hash?: string; ingested_at: string; last_verified_at: string;
    provenance_level: string; evidence_refs: string[]; review_state: string; related_page_ids: string[];
    score: number; score_details: KnowledgeSearchResult['score_details']; temporal_mode: 'current' | 'historical'; reason: string;
  }>;
  follow_up_actions: string[];
  route: {
    searched_backends: string[];
    included_backends: string[];
    reason: string;
    ignored_backends: string[];
    expected_types: CanonicalMemoryMetadata['memory_type'][];
    backend_states: Record<string, 'disabled' | 'not_configured' | 'searched' | 'included' | 'error'>;
  };
  backend_errors: Record<string, string>;
};

export type MemoryLifecycleManager = {
  applyForget(action: { id: string; action: 'archive' | 'hard_delete' }, confirmed: boolean): Promise<unknown>;
};

export type MemoryRuntimeOptions = {
  workspace: MemoryWorkspace;
  classifier: MemoryClassifier;
  policy: MemoryPolicy;
  adapters?: MemoryBackendAdapters;
  lifecycle?: MemoryLifecycleManager;
  now?: () => string;
  createId?: () => string;
  createProposalId?: () => string;
  wikiPolicy?: WikiTimeDecayPolicy;
  recallRankingPolicy?: RecallRankingPolicy;
};

function normalized(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function authorityFor(classification: MemoryClassification): CanonicalMemoryMetadata['authority'] {
  if (classification.target_backends.includes('mem0')) return 'mem0';
  if (classification.target_backends.includes('graphiti')) return 'graphiti';
  return 'ledger';
}

function message(error: unknown): string {
  return safeFailure(error);
}

function canonicalForProjection(
  result: BackendSearchResult,
  backend: 'mem0' | 'graphiti',
  canonicalRecords: StoredCanonicalMemoryRecord[]
): StoredCanonicalMemoryRecord | undefined {
  return canonicalRecords.find((record) => {
    if (record.metadata.id === result.canonical_id || record.metadata.id === result.id) return true;
    if (backend === 'mem0') return record.metadata.backend_refs.mem0.includes(result.id);
    return record.metadata.backend_refs.graphiti.episode_ids.includes(result.id)
      || record.metadata.backend_refs.graphiti.fact_ids.includes(result.id);
  });
}

function authorityResultAllowed(
  result: BackendSearchResult,
  backend: 'mem0' | 'graphiti',
  input: RecallInput,
  ledgerRecords: StoredCanonicalMemoryRecord[]
): boolean {
  const ledger = canonicalForProjection(result, backend, ledgerRecords);
  const resultScope = ledger?.metadata.scope ?? result.scope;
  const resultProject = ledger?.metadata.project_id ?? result.project_id;
  // Scoped queries fail closed for external results that carry no backend scope.
  if (input.scope !== undefined && resultScope !== input.scope) return false;
  if (input.project_id !== undefined && resultProject !== input.project_id) return false;
  return true;
}

export class MemoryRuntime {
  readonly workspace: MemoryWorkspace;
  readonly memories: MarkdownMemoryStore;
  readonly wiki: KnowledgeWikiStore;
  readonly proposals: ProposalStore;
  readonly audit: AuditLog;
  readonly events = new EventEmitter();
  private readonly now: () => string;
  private readonly createId: () => string;
  private readonly createProposalId: () => string;
  private readonly adapters: MemoryBackendAdapters;
  private readonly recallRankingPolicy?: RecallRankingPolicy;
  private lifecycle?: MemoryLifecycleManager;

  constructor(private readonly options: MemoryRuntimeOptions) {
    this.workspace = options.workspace;
    this.memories = new MarkdownMemoryStore(options.workspace);
    this.wiki = new KnowledgeWikiStore(options.workspace, options.wikiPolicy);
    this.proposals = new ProposalStore(options.workspace);
    this.now = options.now ?? (() => new Date().toISOString());
    this.createId = options.createId ?? (() => `mem_${crypto.randomUUID()}`);
    this.createProposalId = options.createProposalId ?? (() => `proposal_${crypto.randomUUID()}`);
    this.adapters = options.adapters ?? {};
    this.recallRankingPolicy = options.recallRankingPolicy;
    this.lifecycle = options.lifecycle;
    this.audit = new AuditLog(options.workspace, this.now);
  }

  async classify(input: RememberInput): Promise<{ classification: MemoryClassification; policy: PolicyResult }> {
    const classification = await this.options.classifier.classify(input.content, input);
    return { classification, policy: await this.options.policy.evaluate(input, classification) };
  }

  async remember(input: RememberInput): Promise<RememberResult> {
    return this.rememberClassified(input, await this.classify(input));
  }

  async findCandidateIds(
    input: Pick<RememberInput, 'scope' | 'project_id'>,
    classification: MemoryClassification
  ): Promise<{ duplicate_ids: string[]; conflict_ids: string[] }> {
    const active = await this.memories.list({ scope: input.scope, projectId: input.project_id, status: 'active' });
    return {
      duplicate_ids: active
        .filter((record) => normalized(record.body) === normalized(classification.canonical_memory))
        .map((record) => record.metadata.id),
      conflict_ids: active
        .filter((record) => normalized(record.body) !== normalized(classification.canonical_memory))
        .filter((record) => normalized(record.metadata.title) === normalized(classification.title))
        .filter((record) => record.metadata.memory_type === classification.memory_type)
        .map((record) => record.metadata.id)
    };
  }

  /** Durably journal a pending operation before calling its domain authority. */
  async writeLedger(
    input: RememberInput,
    evaluation: { classification: MemoryClassification; policy: PolicyResult }
  ): Promise<RememberOperationState> {
    const { classification, policy } = evaluation;
    const operation: RememberOperationState = {
      input,
      evaluation,
      projection_results: {},
      backend_errors: {}
    };
    const base = { policy, classification, backend_errors: operation.backend_errors };
    if (policy.decision === 'reject') {
      operation.result = { ...base, status: 'rejected' };
      return operation;
    }
    if (policy.decision === 'skip') {
      operation.result = { ...base, status: 'skipped' };
      return operation;
    }

    const { duplicate_ids: duplicateIds, conflict_ids: conflictIds } = await this.findCandidateIds(input, classification);
    const needsReview = !input.review_approved && (policy.decision === 'ask' || conflictIds.length > 0);
    if (duplicateIds.length > 0 && !needsReview) {
      operation.result = { ...base, status: 'duplicate', duplicate_ids: duplicateIds };
      return operation;
    }

    if (needsReview) {
      const proposal = await this.proposals.create({
        id: this.createProposalId(),
        candidate: classification.canonical_memory,
        created_at: this.now(),
        scope: input.scope,
        ...(input.project_id === undefined ? {} : { project_id: input.project_id }),
        visibility: input.visibility ?? 'private',
        review_state: 'unreviewed',
        source_refs: input.source_refs,
        classification: {
          memory_type: classification.memory_type,
          confidence: classification.confidence,
          reason: classification.reason
        },
        policy,
        duplicate_ids: duplicateIds,
        conflict_ids: conflictIds,
        recommended_action: 'ask'
      });
      try {
        await this.audit.append({ event: 'proposal_created', proposal_id: proposal.id, status: 'needs_review' });
      } catch (error) {
        operation.backend_errors.audit = message(error);
      }
      operation.result = { ...base, status: 'needs_review', proposal_id: proposal.id };
      return operation;
    }

    const timestamp = this.now();
    const metadata: CanonicalMemoryMetadata = {
      id: this.createId(),
      title: classification.title,
      scope: input.scope,
      ...(input.project_id === undefined ? {} : { project_id: input.project_id }),
      visibility: input.visibility ?? 'private',
      memory_type: classification.memory_type,
      status: 'active',
      review_state: 'approved',
      confidence: classification.confidence,
      created_at: timestamp,
      updated_at: timestamp,
      source_refs: input.source_refs,
      backend_refs: { mem0: [], graphiti: { episode_ids: [], fact_ids: [] } },
      authority: authorityFor(classification),
      operation_state: authorityFor(classification) === 'ledger' ? 'completed' : 'pending',
      hippo_managed: true,
      supersedes: [...new Set(input.supersedes ?? [])],
      superseded_by: []
    };
    operation.canonical = await this.memories.write({ metadata, body: classification.canonical_memory });
    this.events.emit('canonical_written', operation.canonical);
    try {
      await this.audit.append({ event: 'memory_created', canonical_id: metadata.id, status: 'stored' });
    } catch (error) {
      operation.backend_errors.audit = message(error);
    }
    return operation;
  }

  private async recordProjectionAudit(operation: RememberOperationState, backend: 'mem0' | 'graphiti'): Promise<void> {
    try {
      await this.audit.append({
        event: operation.backend_errors[backend] ? 'backend_write_failed' : 'backend_write_succeeded',
        canonical_id: operation.canonical?.metadata.id,
        backend,
        status: operation.backend_errors[backend] ?? 'succeeded'
      });
    } catch (error) {
      operation.backend_errors.audit = message(error);
    }
  }

  /** @deprecated Compatibility alias for callers created before ledger terminology. */
  async writeCanonical(
    input: RememberInput,
    evaluation: { classification: MemoryClassification; policy: PolicyResult }
  ): Promise<RememberOperationState> {
    return this.writeLedger(input, evaluation);
  }

  /** Complete a ledger-first operation in the Mem0 domain authority. */
  async projectMem0(operation: RememberOperationState): Promise<RememberOperationState> {
    if (!operation.canonical || operation.canonical.metadata.authority !== 'mem0') return operation;
    const record = operation.canonical;
    try {
      if (!this.adapters.mem0) throw new Error('Mem0 authority is not configured.');
      const result = await this.adapters.mem0.add({
        canonical_id: record.metadata.id,
        content: record.body,
        metadata: record.metadata
      });
      operation.projection_results.mem0 = result;
      operation.canonical = await this.memories.update({
        metadata: {
          ...record.metadata,
          updated_at: this.now(),
          operation_state: 'completed',
          last_backend_error: undefined,
          backend_refs: { ...record.metadata.backend_refs, mem0: [...new Set([...record.metadata.backend_refs.mem0, ...result.ids])] }
        },
        body: record.body
      });
    } catch (error) {
      operation.backend_errors.mem0 = message(error);
      operation.canonical = await this.memories.update({
        metadata: {
          ...record.metadata,
          updated_at: this.now(),
          operation_state: 'failed',
          last_backend_error: operation.backend_errors.mem0
        },
        body: record.body
      });
    }
    await this.recordProjectionAudit(operation, 'mem0');
    return operation;
  }

  /** Complete a ledger-first operation in the Graphiti domain authority. */
  async projectGraphiti(operation: RememberOperationState): Promise<RememberOperationState> {
    if (!operation.canonical || operation.canonical.metadata.authority !== 'graphiti') return operation;
    const record = operation.canonical;
    try {
      if (!this.adapters.graphiti) throw new Error('Graphiti authority is not configured.');
      const result = await this.adapters.graphiti.add({
        canonical_id: record.metadata.id,
        content: record.body,
        metadata: record.metadata
      });
      operation.projection_results.graphiti = result;
      operation.canonical = await this.memories.update({
        metadata: {
          ...record.metadata,
          updated_at: this.now(),
          operation_state: 'completed',
          last_backend_error: undefined,
          backend_refs: {
            ...record.metadata.backend_refs,
            graphiti: {
              episode_ids: [...new Set([...record.metadata.backend_refs.graphiti.episode_ids, ...result.episode_ids])],
              fact_ids: [...new Set([...record.metadata.backend_refs.graphiti.fact_ids, ...result.fact_ids])]
            }
          }
        },
        body: record.body
      });
    } catch (error) {
      operation.backend_errors.graphiti = message(error);
      operation.canonical = await this.memories.update({
        metadata: {
          ...record.metadata,
          updated_at: this.now(),
          operation_state: 'failed',
          last_backend_error: operation.backend_errors.graphiti
        },
        body: record.body
      });
    }
    await this.recordProjectionAudit(operation, 'graphiti');
    return operation;
  }

  async finalizeRemember(operation: RememberOperationState): Promise<RememberResult> {
    if (operation.result) {
      operation.result.backend_errors = operation.backend_errors;
      return operation.result;
    }
    if (!operation.canonical) throw new Error('Remember operation completed without a canonical record or early result.');
    const { classification, policy } = operation.evaluation;
    return {
      policy,
      classification,
      backend_errors: operation.backend_errors,
      status: Object.keys(operation.backend_errors).length === 0 ? 'stored' : 'stored_with_backend_errors',
      canonical_id: operation.canonical.metadata.id,
      path: operation.canonical.path
    };
  }

  /** Compatibility wrapper for callers that do not need per-node tracing. */
  async rememberClassified(
    input: RememberInput,
    evaluation: { classification: MemoryClassification; policy: PolicyResult }
  ): Promise<RememberResult> {
    const operation = await this.writeLedger(input, evaluation);
    await this.projectMem0(operation);
    await this.projectGraphiti(operation);
    return this.finalizeRemember(operation);
  }

  async reviewProposal(
    id: string,
    action: 'approve' | 'reject' | 'archive' | 'supersede' | 'merge',
    confirmed: boolean,
    targetIds: string[] = []
  ): Promise<RememberResult | { status: 'rejected' | 'archived'; proposal_id: string; target_ids?: string[] }> {
    if (!confirmed) throw new Error('Explicit confirmation is required to review a memory proposal.');
    const proposal = await this.proposals.read(id);
    const exactTargets = [...new Set(targetIds)];
    if (action === 'reject') {
      const { path: _path, ...record } = proposal;
      await this.proposals.update({ ...record, review_state: 'rejected', recommended_action: 'reject' });
      await this.audit.append({ event: 'proposal_rejected', proposal_id: id, status: 'rejected' });
      return { status: 'rejected', proposal_id: id };
    }
    if (action === 'archive') {
      if (exactTargets.length === 0) throw new Error('Archive review requires at least one exact target ID.');
      for (const targetId of exactTargets) {
        if (!this.lifecycle) throw new Error('Lifecycle authority manager is required for archive review.');
        await this.lifecycle.applyForget({ id: targetId, action: 'archive' }, true);
        await this.audit.append({ event: 'memory_archived', canonical_id: targetId, proposal_id: id, status: 'archived' });
      }
      const { path: _path, ...record } = proposal;
      await this.proposals.update({ ...record, review_state: 'rejected', recommended_action: 'reject' });
      return { status: 'archived', proposal_id: id, target_ids: exactTargets };
    }
    if ((action === 'supersede' || action === 'merge') && exactTargets.length === 0) {
      throw new Error(`${action} review requires at least one exact target ID.`);
    }

    const targetRecords = await Promise.all(exactTargets.map((targetId) => this.memories.readById(targetId)));
    const content = action === 'merge'
      ? [...new Set([proposal.candidate, ...targetRecords.map((target) => target.body)])].join('\n\n')
      : proposal.candidate;
    const result = await this.remember({
      content,
      scope: proposal.scope ?? 'global',
      ...(proposal.project_id === undefined ? {} : { project_id: proposal.project_id }),
      visibility: proposal.visibility ?? 'private',
      source_refs: proposal.source_refs,
      review_approved: true,
      ...((action === 'supersede' || action === 'merge') ? { supersedes: exactTargets } : {})
    });
    if ((action === 'approve' || result.status === 'stored') && result.canonical_id) {
      if (action === 'supersede' || action === 'merge') {
        if (!this.lifecycle) throw new Error(`Lifecycle authority manager is required for ${action} review.`);
        for (const target of targetRecords) {
          await this.lifecycle.applyForget({ id: target.metadata.id, action: 'archive' }, true);
          const archived = await this.memories.readById(target.metadata.id);
          await this.memories.update({
            metadata: {
              ...archived.metadata,
              status: action === 'merge' ? 'archived' : 'superseded',
              superseded_by: [...new Set([...archived.metadata.superseded_by, result.canonical_id])],
              updated_at: this.now()
            },
            body: archived.body
          });
          await this.audit.append({
            event: action === 'merge' ? 'memory_merged' : 'memory_superseded',
            canonical_id: target.metadata.id,
            proposal_id: id,
            status: result.canonical_id
          });
        }
      }
      const { path: _path, ...record } = proposal;
      await this.proposals.update({ ...record, review_state: 'approved', recommended_action: 'approve' });
      await this.audit.append({ event: 'proposal_approved', proposal_id: id, canonical_id: result.canonical_id, status: action });
    } else if (result.status === 'duplicate') {
      const { path: _path, ...record } = proposal;
      await this.proposals.update({ ...record, review_state: 'approved', recommended_action: 'approve' });
      await this.audit.append({ event: 'proposal_approved', proposal_id: id, status: 'duplicate' });
    }
    return result;
  }

  setLifecycleManager(lifecycle: MemoryLifecycleManager): void {
    this.lifecycle = lifecycle;
  }

  backendAdapters(): MemoryBackendAdapters {
    return this.adapters;
  }

  hasMem0Adapter(): boolean {
    return this.adapters.mem0 !== undefined;
  }

  hasGraphitiAdapter(): boolean {
    return this.adapters.graphiti !== undefined;
  }

  planRecall(input: RecallInput): RecallPlan {
    return buildRecallPlan(input, { mem0: this.hasMem0Adapter(), graphiti: this.hasGraphitiAdapter() });
  }

  rankRecallCandidates(input: RecallInput, candidates: RecallSource[]): RecallSource[] {
    return rankRecallCandidates(input, candidates, this.recallRankingPolicy);
  }

  async searchMarkdown(input: RecallInput): Promise<RecallSource[]> {
    if (!this.planRecall(input).enabled_backends.includes('ledger')) return [];
    const local = await searchMarkdownMemories(this.memories, input.query, {
      scope: input.scope,
      projectId: input.project_id,
      limit: input.max_sources ?? 10
    });
    return local.map((result) => ({
      backend: 'ledger', authority: result.authority, management: 'hippo_managed', freshness: 'stale_backup',
      id: result.id, canonical_id: result.id, content: result.content, path: result.path,
      confidence: result.confidence, memory_type: result.memory_type, scope: result.scope,
      ...(result.project_id === undefined ? {} : { project_id: result.project_id }),
      why_selected: `Explicit ledger fallback (${result.operation_state}); live ${result.authority} state may differ.`
    }));
  }

  async searchMem0(input: RecallInput): Promise<{ sources: RecallSource[]; error?: string }> {
    if (!this.adapters.mem0 || !this.planRecall(input).enabled_backends.includes('mem0')) return { sources: [] };
    try {
      const ledgerRecords = await this.memories.list();
      const results = await this.adapters.mem0.search(input.query, input);
      return {
        sources: results
          .filter((result) => authorityResultAllowed(result, 'mem0', input, ledgerRecords))
          .map((result) => {
            const ledger = canonicalForProjection(result, 'mem0', ledgerRecords);
            return {
              ...result,
              backend: 'mem0' as const,
              authority: 'mem0' as const,
              management: ledger ? 'hippo_managed' as const : 'external_untracked' as const,
              freshness: 'live' as const,
              backend_reference: result.id,
              ...(ledger ? {
                canonical_id: ledger.metadata.id,
                confidence: ledger.metadata.confidence,
                memory_type: ledger.metadata.memory_type,
                scope: ledger.metadata.scope,
                ...(ledger.metadata.project_id === undefined ? {} : { project_id: ledger.metadata.project_id })
              } : {}),
              why_selected: ledger ? 'Live Hippo-managed Mem0 memory.' : 'Live external Mem0 memory; Hippo lifecycle controls do not apply.'
            };
          })
      };
    } catch (error) {
      return { sources: [], error: message(error) };
    }
  }

  async searchGraphiti(input: RecallInput): Promise<{ sources: RecallSource[]; error?: string }> {
    if (!this.adapters.graphiti || !this.planRecall(input).enabled_backends.includes('graphiti')) return { sources: [] };
    try {
      const ledgerRecords = await this.memories.list();
      const results = await this.adapters.graphiti.search(input.query, input);
      return {
        sources: results
          .filter((result) => authorityResultAllowed(result, 'graphiti', input, ledgerRecords))
          .map((result) => {
            const ledger = canonicalForProjection(result, 'graphiti', ledgerRecords);
            return {
              ...result,
              backend: 'graphiti' as const,
              authority: 'graphiti' as const,
              management: ledger ? 'hippo_managed' as const : 'external_untracked' as const,
              freshness: 'live' as const,
              backend_reference: result.id,
              ...(ledger ? {
                canonical_id: ledger.metadata.id,
                content: ledger.body,
                confidence: ledger.metadata.confidence,
                memory_type: ledger.metadata.memory_type,
                scope: ledger.metadata.scope,
                ...(ledger.metadata.project_id === undefined ? {} : { project_id: ledger.metadata.project_id })
              } : {}),
              why_selected: ledger ? 'Live Hippo-managed Graphiti fact.' : 'Live external Graphiti fact; Hippo lifecycle controls do not apply.'
            };
          })
      };
    } catch (error) {
      return { sources: [], error: message(error) };
    }
  }

  mergeRecallCandidates(...groups: RecallSource[][]): RecallSource[] {
    return groups.flat();
  }

  applyRecallBudget(input: RecallInput, candidates: RecallSource[]): RecallSource[] {
    const maxCharacters = Math.max(0, input.max_characters ?? 4_000);
    const maxSources = Math.max(0, input.max_sources ?? 10);
    let used = 0;
    const sources: RecallSource[] = [];
    for (const candidate of candidates) {
      if (sources.length >= maxSources || used + candidate.content.length > maxCharacters) continue;
      used += candidate.content.length;
      sources.push(candidate);
    }
    return sources;
  }

  async finalizeRecall(
    input: RecallInput,
    sources: RecallSource[],
    plan: RecallPlan,
    backendErrors: Record<string, string>,
    knowledge: KnowledgeSearchResult[] = []
  ): Promise<RecallPacket> {
    const includedBackends = [...new Set(sources.map((source) => source.backend))];
    const backendStates: RecallPacket['route']['backend_states'] = {};
    for (const ignored of plan.ignored_backends) {
      backendStates[ignored.backend] = ignored.reason.includes('not configured') ? 'not_configured' : 'disabled';
    }
    for (const backend of plan.enabled_backends) {
      backendStates[backend] = backendErrors[backend]
        ? 'error'
        : includedBackends.includes(backend) ? 'included' : 'searched';
    }
    return {
      memory_brief: sources.map((source) => source.content),
      sources,
      knowledge_context: knowledge.map((page) => ({
        id: page.id, title: page.title, path: page.path, snippet: page.snippet, kind: page.kind,
        status: page.status, source_path: page.source_path, source_hash: page.source_hash,
        ingested_at: page.ingested_at, last_verified_at: page.last_verified_at,
        provenance_level: page.provenance_level, evidence_refs: page.evidence_refs,
        review_state: page.review_state, related_page_ids: page.related_page_ids,
        score: page.score, score_details: page.score_details,
        temporal_mode: input.temporal_mode ?? 'current',
        reason: `Deterministic Wiki freshness score ${page.score} under policy ${page.score_details.policy_version}.`
      })),
      follow_up_actions: Object.keys(backendErrors).length === 0 ? [] : ['Retry unavailable projections or run reconciliation.'],
      route: {
        searched_backends: plan.enabled_backends,
        included_backends: includedBackends,
        reason: 'Reads are routed to live domain authorities; an explicitly requested ledger backup is ranked as stale fallback.',
        ignored_backends: plan.ignored_backends.map(({ backend, reason }) => `${backend}: ${reason}`),
        expected_types: plan.expected_types,
        backend_states: backendStates
      },
      backend_errors: backendErrors
    };
  }

  async searchWiki(input: RecallInput): Promise<KnowledgeSearchResult[]> {
    if (input.include_knowledge === false) return [];
    const maxSources = Math.max(0, input.max_knowledge_sources ?? 3);
    const maxCharacters = Math.max(0, input.max_knowledge_characters ?? 4_000);
    const ranked = await this.wiki.search(input.query, {
      limit: maxSources,
      temporal_mode: input.temporal_mode ?? 'current',
      now: new Date(this.now())
    });
    let used = 0;
    return ranked.filter((page) => {
      if (used + page.snippet.length > maxCharacters) return false;
      used += page.snippet.length;
      return true;
    });
  }

  async recall(input: RecallInput): Promise<RecallPacket> {
    const plan = this.planRecall(input);
    const [markdown, mem0, graphiti, knowledge] = await Promise.all([
      this.searchMarkdown(input), this.searchMem0(input), this.searchGraphiti(input), this.searchWiki(input)
    ]);
    const backendErrors: Record<string, string> = {};
    if (mem0.error) backendErrors.mem0 = mem0.error;
    if (graphiti.error) backendErrors.graphiti = graphiti.error;
    const merged = this.mergeRecallCandidates(markdown, mem0.sources, graphiti.sources);
    const ranked = this.rankRecallCandidates(input, merged);
    return this.finalizeRecall(input, this.applyRecallBudget(input, ranked), plan, backendErrors, knowledge);
  }
}
