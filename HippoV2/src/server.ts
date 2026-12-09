import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createMemoryBackendAdapters, loadHippoV2Config, type HippoV2Config } from './memory/adapters.js';
import { DeterministicMemoryClassifier, SafeMemoryPolicy } from './memory/defaults.js';
import { LangGraphMemoryRuntime } from './memory/graph.js';
import { checkMemoryHealth } from './memory/health.js';
import { ingestSource } from './memory/ingest.js';
import { buildWikiCatalog } from './memory/wiki-catalog.js';
import { queryWikiChanges, rebuildWikiLog } from './memory/wiki-history.js';
import { previewWikiIndex, rebuildWikiIndex } from './memory/wiki-index.js';
import { inspectWikiSources, lintWiki } from './memory/wiki-inspection.js';
import { buildWikiMaintenance } from './memory/wiki-maintenance.js';
import { WikiPageProposalStore } from './memory/wiki-proposals.js';
import { WikiReviewService } from './memory/wiki-review.js';
import { MemoryMaintenance } from './memory/maintenance.js';
import { CanonicalMemoryIdSchema } from './memory/schema.js';
import { loadRecallRankingPolicy } from './memory/recall-ranking-policy.js';
import { MemoryRuntime, type MemoryBackendAdapters } from './memory/runtime.js';
import { loadWikiTimeDecayPolicySync } from './memory/wiki-policy.js';
import { acquireMemoryWorkspaceWriterLock, resolveMemoryWorkspace, type MemoryWorkspace } from './memory/workspace.js';

const scope = z.enum(['global', 'project', 'repo', 'session']);
const visibility = z.enum(['private', 'project', 'team']);

function text(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] };
}

export type HippoRuntimeOptions = { workspace?: MemoryWorkspace; adapters?: MemoryBackendAdapters; config?: HippoV2Config; lifecycle?: import('./memory/runtime.js').MemoryLifecycleManager };

/** Create the shared production runtime without starting the MCP stdio transport. */
export function createHippoMemoryRuntime(options: HippoRuntimeOptions = {}): MemoryRuntime {
  const config = options.config ?? loadHippoV2Config();
  const workspace = options.workspace ?? resolveMemoryWorkspace({ env: { ...process.env, HIPPO_MEMORY_HOME: config.memoryHome } });
  acquireMemoryWorkspaceWriterLock(workspace);
  const adapters = options.adapters ?? createMemoryBackendAdapters(config);
  return new MemoryRuntime({
    workspace,
    classifier: new DeterministicMemoryClassifier(),
    policy: new SafeMemoryPolicy(),
    adapters,
    wikiPolicy: loadWikiTimeDecayPolicySync(config.wikiTimeDecayPolicyPath),
    recallRankingPolicy: loadRecallRankingPolicy(config.recallRankingPolicyPath),
    ...(options.lifecycle === undefined ? {} : { lifecycle: options.lifecycle })
  });
}

export function createHippoMcpServer(options: HippoRuntimeOptions = {}): McpServer {
  const config = options.config ?? loadHippoV2Config();
  const workspace = options.workspace ?? resolveMemoryWorkspace({ env: { ...process.env, HIPPO_MEMORY_HOME: config.memoryHome } });
  const adapters = options.adapters ?? createMemoryBackendAdapters(config);
  const runtime = createHippoMemoryRuntime({ ...options, workspace, config, adapters });
  const lifecycle = new MemoryMaintenance(runtime.memories, adapters, () => new Date().toISOString(), runtime.audit);
  runtime.setLifecycleManager(lifecycle);
  const graph = new LangGraphMemoryRuntime(runtime, lifecycle);
  const wikiProposals = new WikiPageProposalStore(workspace);
  const wikiReview = new WikiReviewService(runtime.wiki, wikiProposals, runtime.audit, {
    memoryExists: async (id) => (await runtime.memories.list()).some((memory) =>
      memory.metadata.id === id
      && memory.metadata.status === 'active'
      && memory.metadata.review_state === 'approved'
      && memory.metadata.operation_state === 'completed'
      && memory.metadata.superseded_by.length === 0
      && (!memory.metadata.expires_at || Date.parse(memory.metadata.expires_at) > Date.now()))
  });
  const server = new McpServer({ name: 'hippo-v2', version: '0.1.0' });

  const rememberSchema = z.object({
    content: z.string().min(1), scope, project_id: z.string().min(1).optional(),
    visibility: visibility.optional(), source_refs: z.array(z.string().min(1)).min(1), force: z.boolean().optional()
  });
  server.registerTool('remember', { description: 'Journal a durable pending operation, then complete it in the routed Mem0 or Graphiti domain authority.', inputSchema: rememberSchema },
    async (input) => text(await graph.remember(input)));

  server.registerTool('recall', { description: 'Query live Mem0/Graphiti domain authorities plus Wiki documents; optionally include the stale ledger backup.', inputSchema: z.object({
    query: z.string().min(1), scope: scope.optional(), project_id: z.string().min(1).optional(),
    include_knowledge: z.boolean().optional(), include_ledger_fallback: z.boolean().optional(),
    authorities: z.array(z.enum(['mem0', 'graphiti'])).min(1).optional(),
    temporal_mode: z.enum(['current', 'historical']).optional(),
    max_sources: z.number().int().min(0).max(50).optional(), max_characters: z.number().int().min(0).max(50_000).optional(),
    max_knowledge_sources: z.number().int().min(0).max(50).optional(),
    max_knowledge_characters: z.number().int().min(0).max(50_000).optional()
  }) }, async (input) => text(await graph.recall(input)));

  server.registerTool('classify_memory', { description: 'Classify and apply safety policy without writing.', inputSchema: rememberSchema },
    async (input) => text(await runtime.classify(input)));

  server.registerTool('propose_memories', { description: 'Create a reviewable proposal without activating durable memory.', inputSchema: rememberSchema }, async (input) => {
    const { classification, policy } = await runtime.classify(input);
    if (policy.decision === 'reject' || policy.decision === 'skip') {
      return text({ status: policy.decision === 'reject' ? 'rejected' : 'skipped', classification, policy });
    }
    const candidates = await runtime.findCandidateIds(input, classification);
    const proposal = await runtime.proposals.create({
      id: `proposal_${randomUUID()}`, candidate: classification.canonical_memory, created_at: new Date().toISOString(),
      scope: input.scope, ...(input.project_id === undefined ? {} : { project_id: input.project_id }),
      visibility: input.visibility ?? 'private', review_state: 'unreviewed', source_refs: input.source_refs,
      classification: { memory_type: classification.memory_type, confidence: classification.confidence, reason: classification.reason },
      policy, duplicate_ids: candidates.duplicate_ids, conflict_ids: candidates.conflict_ids, recommended_action: 'ask'
    });
    await runtime.audit.append({ event: 'proposal_created', proposal_id: proposal.id, status: 'needs_review' });
    return text(proposal);
  });

  server.registerTool('review', { description: 'Approve, reject, archive, supersede, or merge a proposal. Mutation requires explicit confirmation and lifecycle actions require exact target IDs.', inputSchema: z.object({
    proposal_id: z.string().min(1),
    action: z.enum(['approve', 'reject', 'archive', 'supersede', 'merge']),
    target_ids: z.array(z.string().min(1)).optional(),
    confirmed: z.boolean()
  }) }, async (input) => text(await graph.review(input)));

  server.registerTool('ingest', { description: 'Ingest an allowlisted local text or Markdown file as source-backed wiki knowledge.', inputSchema: z.object({ path: z.string().min(1) }) },
    async (input) => text(await ingestSource(input.path, runtime.wiki, { audit: runtime.audit })));

  server.registerTool('wiki_source_status', { description: 'Read-only comparison of ingested Wiki sources with their current files.', inputSchema: z.object({
    source_id: z.string().min(1).optional()
  }) }, async (input) => text(await inspectWikiSources(runtime.wiki, input.source_id)));

  server.registerTool('wiki_lint', { description: 'Read-only deterministic Wiki structure and source-freshness diagnostics.', inputSchema: z.object({
    limit: z.number().int().min(0).max(1_000).optional()
  }) }, async (input) => text(await lintWiki(runtime.wiki, { limit: input.limit })));

  server.registerTool('wiki_catalog', { description: 'Read-only deterministic catalog of Wiki pages and lifecycle counts.' }, async () => {
    const [memories, memoryProposals, wikiDrafts] = await Promise.all([
      runtime.memories.list(), runtime.proposals.list(), wikiProposals.list()
    ]);
    return text(await buildWikiCatalog(runtime.wiki, {
      memory_count: memories.length, memory_proposal_count: memoryProposals.length, wiki_proposal_count: wikiDrafts.length
    }));
  });

  server.registerTool('wiki_index_preview', { description: 'Preview the derived human-readable Wiki index without writing it.' },
    async () => text(await previewWikiIndex(runtime.wiki)));

  server.registerTool('wiki_index_rebuild', { description: 'Atomically rebuild the derived Wiki index. Requires confirmation.', inputSchema: z.object({
    confirmed: z.boolean()
  }) }, async (input) => text(await rebuildWikiIndex(runtime.wiki, workspace, input.confirmed, { audit: runtime.audit })));

  server.registerTool('propose_wiki_page', { description: 'Store an evidence-backed taxonomy page draft in the inactive Wiki review inbox.', inputSchema: z.object({
    page_id: CanonicalMemoryIdSchema,
    kind: z.enum(['concept', 'entity', 'project', 'procedure', 'decision', 'troubleshooting']),
    title: z.string().min(1).max(500), body: z.string().max(1_000_000),
    provenance_level: z.enum(['authority_backed', 'synthesized', 'unverified']),
    evidence_refs: z.array(z.string().min(1).max(500)).min(1).max(100),
    related_page_ids: z.array(CanonicalMemoryIdSchema).max(200).optional(), subject_key: z.string().min(1).max(500).optional(),
    creator: z.string().min(1)
  }) }, async (input) => text(await wikiReview.propose(input)));

  server.registerTool('review_wiki_page', { description: 'Approve, reject, or dispute a Wiki page proposal. Requires confirmation.', inputSchema: z.object({
    proposal_id: CanonicalMemoryIdSchema, action: z.enum(['approve', 'reject', 'dispute']), confirmed: z.boolean(),
    review_notes: z.string().max(2_000).optional()
  }) }, async (input) => text(await wikiReview.review(input)));

  server.registerTool('wiki_changes', { description: 'Read-only filtered history of structured Wiki lifecycle events.', inputSchema: z.object({
    since: z.string().datetime({ offset: true }).optional(), page_id: CanonicalMemoryIdSchema.optional(),
    source_id: CanonicalMemoryIdSchema.optional(),
    event_types: z.array(z.enum([
      'wiki_source_ingested', 'wiki_source_updated', 'wiki_source_verified', 'wiki_proposal_created',
      'wiki_proposal_approved', 'wiki_proposal_rejected', 'wiki_proposal_disputed', 'wiki_page_published',
      'wiki_index_rebuilt'
    ])).max(9).optional(),
    limit: z.number().int().min(0).max(1_000).optional()
  }) }, async (input) => text(await queryWikiChanges(runtime.audit, input)));

  server.registerTool('wiki_log_rebuild', { description: 'Rebuild the human-readable Wiki log from structured audit events. Requires confirmation.', inputSchema: z.object({
    confirmed: z.boolean()
  }) }, async (input) => text(await rebuildWikiLog(runtime.audit, workspace, input.confirmed)));

  server.registerTool('wiki_maintenance_next', { description: 'Read-only deterministic prioritization of Wiki maintenance work.', inputSchema: z.object({
    limit: z.number().int().min(0).max(500).optional()
  }) }, async (input) => text(await buildWikiMaintenance(runtime.wiki, wikiProposals, { limit: input.limit })));

  server.registerTool('amnesia_preview', { description: 'Preview Hippo-managed ledger entries and exact live-backend references matching a topic.', inputSchema: z.object({ query: z.string().min(1) }) },
    async (input) => text(await lifecycle.previewForget(input.query)));

  server.registerTool('amnesia_apply', { description: 'Archive or hard-delete an exact Hippo-managed memory in its live authority, then update the ledger. Requires confirmation.', inputSchema: z.object({
    id: z.string().min(1), action: z.enum(['archive', 'hard_delete']), confirmed: z.boolean()
  }) }, async (input) => text(await graph.forget(input)));

  server.registerTool('reconcile_preview', { description: 'Read-only backend projection reconciliation plan.' },
    async () => text(await lifecycle.previewReconciliation()));

  server.registerTool('reconcile_apply', { description: 'Apply an exact projection repair plan. Requires confirmation.', inputSchema: z.object({
    issues: z.array(z.object({
      canonical_id: z.string().min(1),
      backend: z.enum(['mem0', 'graphiti']),
      state: z.enum(['missing', 'stale', 'orphan', 'uncheckable']),
      reason: z.string().min(1),
      missing_refs: z.object({
        memory_ids: z.array(z.string().min(1)).optional(),
        episode_ids: z.array(z.string().min(1)).optional(),
        fact_ids: z.array(z.string().min(1)).optional()
      }).optional()
    })),
    confirmed: z.boolean()
  }) }, async (input) => text(await graph.reconcile(input)));

  server.registerTool('health', { description: 'Check the local operation ledger, Wiki, and configured domain authorities.' },
    async () => text(await checkMemoryHealth(workspace, adapters)));

  return server;
}

export async function runStdioServer(): Promise<void> {
  const config = loadHippoV2Config();
  const workspace = resolveMemoryWorkspace({ env: { ...process.env, HIPPO_MEMORY_HOME: config.memoryHome } });
  acquireMemoryWorkspaceWriterLock(workspace);
  await createHippoMcpServer({ workspace, config }).connect(new StdioServerTransport());
}
