import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { MemoryMaintenance, type ForgetAction, type ReconciliationIssue } from './maintenance.js';
import { reviewReconciliationIssues, type ReconciliationReviewResult } from './reconciliation-review.js';
import type { RecallPlan } from './recall-ranking.js';
import type { KnowledgeSearchResult } from './wiki.js';
import type {
  MemoryClassification,
  MemoryRuntime,
  PolicyResult,
  RecallInput,
  RecallPacket,
  RecallSource,
  RememberInput,
  RememberOperationState,
  RememberResult
} from './runtime.js';

const RememberState = Annotation.Root({
  request: Annotation<RememberInput>,
  normalized: Annotation<boolean>,
  evaluation: Annotation<{ classification: MemoryClassification; policy: PolicyResult } | undefined>,
  operation: Annotation<RememberOperationState | undefined>,
  result: Annotation<RememberResult | undefined>
});

const RecallState = Annotation.Root({
  request: Annotation<RecallInput>,
  normalized: Annotation<boolean>,
  plan: Annotation<RecallPlan | undefined>,
  ledgerCandidates: Annotation<RecallSource[]>,
  mem0Candidates: Annotation<RecallSource[]>,
  graphitiCandidates: Annotation<RecallSource[]>,
  knowledgeContext: Annotation<KnowledgeSearchResult[]>,
  mem0Error: Annotation<string | undefined>,
  graphitiError: Annotation<string | undefined>,
  backendErrors: Annotation<Record<string, string>>,
  mergedCandidates: Annotation<RecallSource[]>,
  rankedCandidates: Annotation<RecallSource[]>,
  budgetedSources: Annotation<RecallSource[]>,
  result: Annotation<RecallPacket | undefined>
});

/**
 * Build the Studio-exportable remember workflow. The classification/policy node
 * is deliberately separate from the ledger-first pending operation so its decision
 * is traceable in LangSmith and never evaluated twice.
 */
export function buildRememberGraph(runtime: MemoryRuntime) {
  return new StateGraph(RememberState)
    .addNode('normalize_input', (state) => ({
      request: { ...state.request, content: state.request.content.trim() },
      normalized: true
    }))
    .addNode('classify_and_apply_policy', async (state) => ({
      evaluation: await runtime.classify(state.request)
    }))
    .addNode('write_ledger_pending', async (state) => {
      if (!state.evaluation) throw new Error('Remember workflow has no policy evaluation.');
      return { operation: await runtime.writeLedger(state.request, state.evaluation) };
    })
    .addNode('complete_mem0_authority', async (state) => {
      if (!state.operation) throw new Error('Remember workflow has no canonical-write result.');
      return { operation: await runtime.projectMem0(state.operation) };
    })
    .addNode('complete_graphiti_authority', async (state) => {
      if (!state.operation) throw new Error('Remember workflow has no Mem0 projection result.');
      return { operation: await runtime.projectGraphiti(state.operation) };
    })
    .addNode('finalize_response', async (state) => {
      if (!state.operation) throw new Error('Remember workflow has no projection result.');
      return { result: await runtime.finalizeRemember(state.operation) };
    })
    .addEdge(START, 'normalize_input')
    .addEdge('normalize_input', 'classify_and_apply_policy')
    .addEdge('classify_and_apply_policy', 'write_ledger_pending')
    .addEdge('write_ledger_pending', 'complete_mem0_authority')
    .addEdge('complete_mem0_authority', 'complete_graphiti_authority')
    .addEdge('complete_graphiti_authority', 'finalize_response')
    .addEdge('finalize_response', END)
    .compile({ name: 'hippo_remember' });
}

/**
 * Build the Studio-exportable recall workflow. Each source and reduction phase
 * has its own node so Studio traces expose the optional ledger fallback and live
 * Mem0/Graphiti authority searches instead of a single opaque runtime call.
 */
export function buildRecallGraph(runtime: MemoryRuntime) {
  return new StateGraph(RecallState)
    .addNode('normalize_query', (state) => ({
      request: { ...state.request, query: state.request.query.trim() },
      normalized: true
    }))
    .addNode('plan_recall', (state) => ({ plan: runtime.planRecall(state.request) }))
    .addNode('search_ledger_backup', async (state) => ({ ledgerCandidates: await runtime.searchMarkdown(state.request) }))
    .addNode('search_mem0', async (state) => {
      const result = await runtime.searchMem0(state.request);
      return { mem0Candidates: result.sources, mem0Error: result.error };
    })
    .addNode('search_graphiti', async (state) => {
      const result = await runtime.searchGraphiti(state.request);
      return { graphitiCandidates: result.sources, graphitiError: result.error };
    })
    .addNode('search_wiki', async (state) => ({ knowledgeContext: await runtime.searchWiki(state.request) }))
    .addNode('merge_candidates', (state) => ({
      mergedCandidates: runtime.mergeRecallCandidates(
        state.ledgerCandidates ?? [], state.mem0Candidates ?? [], state.graphitiCandidates ?? []
      ),
      backendErrors: {
        ...(state.mem0Error ? { mem0: state.mem0Error } : {}),
        ...(state.graphitiError ? { graphiti: state.graphitiError } : {})
      }
    }))
    .addNode('rank_candidates', (state) => ({
      rankedCandidates: runtime.rankRecallCandidates(state.request, state.mergedCandidates ?? [])
    }))
    .addNode('apply_budget', (state) => ({
      budgetedSources: runtime.applyRecallBudget(state.request, state.rankedCandidates ?? [])
    }))
    .addNode('finalize_packet', async (state) => ({
      result: await runtime.finalizeRecall(
        state.request,
        state.budgetedSources ?? [],
        state.plan ?? runtime.planRecall(state.request),
        state.backendErrors ?? {},
        state.knowledgeContext ?? []
      )
    }))
    .addEdge(START, 'normalize_query')
    .addEdge('normalize_query', 'plan_recall')
    .addEdge('plan_recall', 'search_ledger_backup')
    .addEdge('plan_recall', 'search_mem0')
    .addEdge('plan_recall', 'search_graphiti')
    .addEdge('plan_recall', 'search_wiki')
    .addEdge(['search_ledger_backup', 'search_mem0', 'search_graphiti'], 'merge_candidates')
    .addEdge('merge_candidates', 'rank_candidates')
    .addEdge('rank_candidates', 'apply_budget')
    .addEdge(['apply_budget', 'search_wiki'], 'finalize_packet')
    .addEdge('finalize_packet', END)
    .compile({ name: 'hippo_recall' });
}

export type ReviewGraphInput = {
  proposal_id: string;
  action: 'approve' | 'reject' | 'archive' | 'supersede' | 'merge';
  target_ids?: string[];
  confirmed: boolean;
};
export type ReconciliationGraphInput = { issues: ReconciliationIssue[]; confirmed: boolean };
export type ReconciliationJobInput = { apply: boolean };
export type ForgetGraphInput = ForgetAction & { confirmed: boolean };

const ReviewState = Annotation.Root({ request: Annotation<ReviewGraphInput>, result: Annotation<unknown>() });
const ReconciliationState = Annotation.Root({ request: Annotation<ReconciliationGraphInput>, result: Annotation<unknown>() });
const ReconciliationJobState = Annotation.Root({
  request: Annotation<ReconciliationJobInput>,
  issues: Annotation<ReconciliationIssue[]>,
  review: Annotation<ReconciliationReviewResult | undefined>,
  result: Annotation<unknown>()
});
const ForgetState = Annotation.Root({ request: Annotation<ForgetGraphInput>, result: Annotation<unknown>() });

function requireConfirmation(confirmed: boolean): void {
  if (!confirmed) throw new Error('Explicit confirmation is required for lifecycle mutation.');
}

export function buildReviewGraph(runtime: MemoryRuntime) {
  return new StateGraph(ReviewState)
    .addNode('validate_confirmation', (state) => { requireConfirmation(state.request.confirmed); return {}; })
    .addNode('apply_review', async (state) => ({
      result: await runtime.reviewProposal(
        state.request.proposal_id,
        state.request.action,
        state.request.confirmed,
        state.request.target_ids ?? []
      )
    }))
    .addEdge(START, 'validate_confirmation')
    .addEdge('validate_confirmation', 'apply_review')
    .addEdge('apply_review', END)
    .compile({ name: 'hippo_review' });
}

export function buildReconciliationGraph(maintenance: MemoryMaintenance) {
  return new StateGraph(ReconciliationState)
    .addNode('validate_confirmation', (state) => { requireConfirmation(state.request.confirmed); return {}; })
    .addNode('apply_reconciliation', async (state) => ({
      result: await maintenance.applyReconciliation(state.request.issues, state.request.confirmed)
    }))
    .addEdge(START, 'validate_confirmation')
    .addEdge('validate_confirmation', 'apply_reconciliation')
    .addEdge('apply_reconciliation', END)
    .compile({ name: 'hippo_reconcile' });
}

/** Full scheduled workflow: discover issues, review them, then apply only approved repairs. */
export function buildReconciliationJobGraph(maintenance: MemoryMaintenance) {
  return new StateGraph(ReconciliationJobState)
    .addNode('preview_reconciliation', async () => ({ issues: await maintenance.previewReconciliation() }))
    .addNode('review_reconciliation', async (state) => {
      const review = await reviewReconciliationIssues(state.issues);
      await maintenance.recordReconciliationReview(review.rejected.map((decision) => decision.issue));
      return { review };
    })
    .addNode('apply_approved_reconciliation', async (state) => {
      if (!state.request.apply) return { result: { status: 'preview_only', issues: state.issues, review: state.review } };
      const approved = state.review?.approved ?? [];
      const applied = approved.length === 0 ? [] : await maintenance.applyReconciliation(approved, true);
      return { result: { status: 'completed', discovered: state.issues.length, approved: approved.length, rejected: state.review?.rejected.length ?? 0, applied, review: state.review } };
    })
    .addNode('finalize_reconciliation', (state) => ({ result: state.result }))
    .addEdge(START, 'preview_reconciliation')
    .addEdge('preview_reconciliation', 'review_reconciliation')
    .addEdge('review_reconciliation', 'apply_approved_reconciliation')
    .addEdge('apply_approved_reconciliation', 'finalize_reconciliation')
    .addEdge('finalize_reconciliation', END)
    .compile({ name: 'hippo_reconcile_job' });
}

export function buildForgetGraph(maintenance: MemoryMaintenance) {
  return new StateGraph(ForgetState)
    .addNode('validate_confirmation', (state) => { requireConfirmation(state.request.confirmed); return {}; })
    .addNode('apply_forget', async (state) => ({
      result: await maintenance.applyForget(
        { id: state.request.id, action: state.request.action },
        state.request.confirmed
      )
    }))
    .addEdge(START, 'validate_confirmation')
    .addEdge('validate_confirmation', 'apply_forget')
    .addEdge('apply_forget', END)
    .compile({ name: 'hippo_forget' });
}

export class LangGraphMemoryRuntime {
  readonly rememberNodes = ['normalize_input', 'classify_and_apply_policy', 'write_ledger_pending', 'complete_mem0_authority', 'complete_graphiti_authority', 'finalize_response'] as const;
  readonly recallNodes = ['normalize_query', 'plan_recall', 'search_ledger_backup', 'search_mem0', 'search_graphiti', 'search_wiki', 'merge_candidates', 'rank_candidates', 'apply_budget', 'finalize_packet'] as const;
  private readonly rememberGraph;
  private readonly recallGraph;
  private readonly reviewGraph;
  private readonly reconciliationGraph;
  private readonly forgetGraph;

  constructor(runtime: MemoryRuntime, maintenance?: MemoryMaintenance) {
    const lifecycle = maintenance ?? new MemoryMaintenance(
      runtime.memories,
      runtime.backendAdapters(),
      () => new Date().toISOString(),
      runtime.audit
    );
    this.rememberGraph = buildRememberGraph(runtime);
    this.recallGraph = buildRecallGraph(runtime);
    this.reviewGraph = buildReviewGraph(runtime);
    this.reconciliationGraph = buildReconciliationGraph(lifecycle);
    this.forgetGraph = buildForgetGraph(lifecycle);
  }

  async remember(input: RememberInput): Promise<RememberResult> {
    const state = await this.rememberGraph.invoke({ request: input, normalized: false, evaluation: undefined, operation: undefined, result: undefined });
    if (!state.result) throw new Error('Remember graph completed without a result.');
    return state.result;
  }

  async recall(input: RecallInput): Promise<RecallPacket> {
    const state = await this.recallGraph.invoke({
      request: input,
      normalized: false,
      plan: undefined,
      ledgerCandidates: [],
      mem0Candidates: undefined,
      graphitiCandidates: undefined,
      knowledgeContext: [],
      mem0Error: undefined,
      graphitiError: undefined,
      backendErrors: {},
      mergedCandidates: [],
      rankedCandidates: [],
      budgetedSources: [],
      result: undefined
    });
    if (!state.result) throw new Error('Recall graph completed without a result.');
    return state.result;
  }

  async review(input: ReviewGraphInput): Promise<unknown> {
    const state = await this.reviewGraph.invoke({ request: input, result: undefined });
    if (state.result === undefined) throw new Error('Review graph completed without a result.');
    return state.result;
  }

  async reconcile(input: ReconciliationGraphInput): Promise<unknown> {
    const state = await this.reconciliationGraph.invoke({ request: input, result: undefined });
    if (state.result === undefined) throw new Error('Reconciliation graph completed without a result.');
    return state.result;
  }

  async forget(input: ForgetGraphInput): Promise<unknown> {
    const state = await this.forgetGraph.invoke({ request: input, result: undefined });
    if (state.result === undefined) throw new Error('Forget graph completed without a result.');
    return state.result;
  }
}
