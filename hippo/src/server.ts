import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ClassifierClient } from './classifier.js';
import { validateDecision } from './policy.js';
import { GraphitiBackend } from './backends/graphiti.js';
import { Mem0Backend } from './backends/mem0.js';
import { buildDreamReview, dedupeDreamEpisodeDeletes, loadDreamReview, markDreamReviewApplied, saveDreamReview, selectDreamActions, type DreamMemory } from './dream.js';
import { settleRecallResults } from './recall.js';
import { AmnesiaInputSchema, ClassifyToolInputSchema, DreamApplyInputSchema, DreamReviewInputSchema, RecallInputSchema, RememberInputSchema, type AmnesiaCandidateKind, type ClassifierInput, type DreamAction, type RecallIntent, type Scope, type SourceKind } from './schemas.js';

const config = {
  port: Number(process.env.HIPPO_PORT ?? process.env.MEMORY_ROUTER_PORT ?? 8766),
  graphitiUrl: process.env.GRAPHITI_MCP_URL ?? 'http://localhost:8000/mcp',
  mem0Url: process.env.MEM0_MCP_URL ?? 'https://mcp.mem0.ai/mcp',
  mem0ApiKey: process.env.MEM0_API_KEY,
  memoryLlmApiKey: process.env.HIPPO_MEMORY_LLM_API_KEY ?? process.env.HIPPO_LLM_API_KEY ?? process.env.MEMORY_ROUTER_LLM_API_KEY,
  memoryLlmBaseUrl: process.env.HIPPO_MEMORY_LLM_BASE_URL ?? process.env.HIPPO_LLM_BASE_URL ?? process.env.MEMORY_ROUTER_LLM_BASE_URL,
  memoryLlmModel: process.env.HIPPO_MEMORY_LLM_MODEL ?? process.env.HIPPO_LLM_MODEL ?? process.env.MEMORY_ROUTER_LLM_MODEL,
  recallLlmApiKey: process.env.HIPPO_RECALL_LLM_API_KEY ?? process.env.HIPPO_LLM_API_KEY ?? process.env.MEMORY_ROUTER_LLM_API_KEY,
  recallLlmBaseUrl: process.env.HIPPO_RECALL_LLM_BASE_URL ?? process.env.HIPPO_LLM_BASE_URL ?? process.env.MEMORY_ROUTER_LLM_BASE_URL,
  recallLlmModel: process.env.HIPPO_RECALL_LLM_MODEL ?? process.env.HIPPO_LLM_MODEL ?? process.env.MEMORY_ROUTER_LLM_MODEL,
  timeoutMs: Number(process.env.HIPPO_LLM_TIMEOUT_MS ?? process.env.MEMORY_ROUTER_LLM_TIMEOUT_MS ?? 15000),
  recallIntentMode: process.env.HIPPO_RECALL_INTENT_MODE ?? 'letter'
};

const memoryClassifier = new ClassifierClient({ apiKey: config.memoryLlmApiKey, baseUrl: config.memoryLlmBaseUrl, model: config.memoryLlmModel, timeoutMs: config.timeoutMs });
const recallClassifier = new ClassifierClient({ apiKey: config.recallLlmApiKey, baseUrl: config.recallLlmBaseUrl, model: config.recallLlmModel, timeoutMs: config.timeoutMs });
const graphiti = new GraphitiBackend(config.graphitiUrl);
const mem0 = new Mem0Backend(config.mem0Url, config.mem0ApiKey);

function text(value: unknown) { return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] }; }
function classifierInput(i: { content: string; source: SourceKind; scope: Scope; project_id?: string; current_task?: string }): ClassifierInput { return { candidate: i.content, source: { kind: i.source, timestamp: new Date().toISOString(), scope_hint: i.scope, project: i.project_id, explicit_remember_request: i.source === 'explicit' }, context: { current_task: i.current_task, known_backends: ['mem0', 'graphiti'] } }; }

type RecallItem = { backend: 'mem0' | 'graphiti'; id: string; text: string; kind: 'memory' | 'fact' | 'node' };
type GraphitiRecallItem = RecallItem & { backend: 'graphiti'; episode_ids?: string[] };
type AmnesiaCandidate = { ref: string; kind: AmnesiaCandidateKind; backend: 'mem0' | 'graphiti'; id: string; summary: string };
const MAX_MEM0_RECALL_RESULTS = 5;
const MAX_GRAPHITI_RECALL_FACTS = 5;
const MAX_GRAPHITI_RECALL_NODES = 3;
const GRAPHITI_NODE_RECALL_TYPES = new Set(['project_config', 'procedure', 'decision', 'bug_root_cause', 'entity_fact']);
const PARALLEL_INTENT_RECALL_REASON = 'Speculative parallel recall: searched both backends while LLM classified which results to include.';

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

function normalizeMemoryText(value: string) {
  return value.toLowerCase().trim().replace(/^[-*]\s+/, '').replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
}

function extractMem0Items(value: unknown): RecallItem[] {
  const root = objectValue(value);
  const structured = objectValue(root?.structuredContent);
  const results = structured?.results ?? root?.results;
  if (!Array.isArray(results)) return [];
  return results.flatMap((item, index) => {
    const result = objectValue(item);
    if (!result) return [];
    const memory = result?.memory;
    if (typeof memory !== 'string' || !memory.trim()) return [];
    return [{ backend: 'mem0' as const, id: typeof result.id === 'string' ? result.id : `mem0-${index}`, text: memory, kind: 'memory' as const }];
  });
}

function mem0MetadataMatches(item: Record<string, unknown>, projectId: string | undefined, scope: Scope) {
  const metadata = objectValue(item.metadata) ?? objectValue(item.metadata_);
  if (!metadata) return true;
  if (projectId) return metadata.project_id === projectId;
  return metadata.scope === scope;
}

function filterMem0Results(value: unknown, projectId: string | undefined, scope: Scope) {
  const root = objectValue(value);
  const structured = objectValue(root?.structuredContent);
  const container = structured && Array.isArray(structured.results) ? structured : root;
  if (!container || !Array.isArray(container.results)) return value;
  const results = container.results.filter((item) => {
    const result = objectValue(item);
    return result ? mem0MetadataMatches(result, projectId, scope) : false;
  });
  if (container === structured) return { ...root, structuredContent: { ...structured, results } };
  return { ...root, results };
}

function extractGraphitiItems(value: unknown): GraphitiRecallItem[] {
  const root = objectValue(value);
  const factsResult = objectValue(objectValue(root?.facts)?.structuredContent)?.result ?? objectValue(root?.facts)?.result;
  const facts = objectValue(factsResult)?.facts;
  const factItems: GraphitiRecallItem[] = Array.isArray(facts) ? facts.flatMap((item, index) => {
    const fact = objectValue(item);
    if (!fact) return [];
    const text = fact?.fact;
    if (typeof text !== 'string' || !text.trim()) return [];
    const episode_ids = Array.isArray(fact.episodes) ? fact.episodes.filter((episode): episode is string => typeof episode === 'string' && Boolean(episode.trim())) : [];
    return [{ backend: 'graphiti' as const, id: typeof fact.uuid === 'string' ? fact.uuid : `graphiti-${index}`, text, kind: 'fact' as const, ...(episode_ids.length ? { episode_ids } : {}) }];
  }) : [];
  const nodesResult = objectValue(objectValue(root?.nodes)?.structuredContent)?.result ?? objectValue(root?.nodes)?.result;
  const nodes = objectValue(nodesResult)?.nodes;
  const nodeItems: GraphitiRecallItem[] = Array.isArray(nodes) ? nodes.flatMap((item, index) => {
    const node = objectValue(item);
    if (!node) return [];
    const name = typeof node.name === 'string' ? node.name.trim() : '';
    const summary = typeof node.summary === 'string' ? node.summary.trim() : '';
    const text = summary && name ? `${name}: ${summary}` : summary || name;
    if (!text) return [];
    return [{ backend: 'graphiti' as const, id: typeof node.uuid === 'string' ? node.uuid : `graphiti-node-${index}`, text, kind: 'node' as const }];
  }) : [];
  return [...factItems, ...nodeItems];
}

function makeAmnesiaRef(prefix: string, index: number) {
  return `${prefix}${index + 1}`;
}

export function extractMem0AmnesiaCandidates(value: unknown): AmnesiaCandidate[] {
  return extractMem0Items(value).map((item, index) => ({ ref: makeAmnesiaRef('M', index), kind: 'mem0_memory', backend: 'mem0', id: item.id, summary: item.text }));
}

export function extractGraphitiFactAmnesiaCandidates(value: unknown): AmnesiaCandidate[] {
  const root = objectValue(value);
  const factsResult = objectValue(objectValue(root?.facts)?.structuredContent)?.result ?? objectValue(root?.facts)?.result;
  const facts = objectValue(factsResult)?.facts;
  if (!Array.isArray(facts)) return [];
  return facts.flatMap((item, index) => {
    const fact = objectValue(item);
    const text = fact?.fact;
    const uuid = fact?.uuid;
    if (typeof text !== 'string' || !text.trim() || typeof uuid !== 'string' || !uuid.trim()) return [];
    return [{ ref: makeAmnesiaRef('G', index), kind: 'graphiti_fact' as const, backend: 'graphiti' as const, id: uuid, summary: text }];
  });
}

export function extractGraphitiEpisodeMemories(value: unknown): DreamMemory[] {
  const root = objectValue(value);
  const structured = objectValue(root?.structuredContent);
  const result = objectValue(structured?.result) ?? objectValue(root?.result);
  const episodes = structured?.episodes ?? result?.episodes ?? root?.episodes;
  if (!Array.isArray(episodes)) return [];
  return episodes.flatMap((item, index) => {
    const episode = objectValue(item);
    if (!episode) return [];
    const content = episode.content;
    if (typeof content !== 'string' || !content.trim()) return [];
    const uuid = typeof episode.uuid === 'string' ? episode.uuid : `graphiti-episode-${index}`;
    return [{
      backend: 'graphiti' as const,
      id: uuid,
      content,
      episode_ids: [uuid],
      ...(typeof episode.created_at === 'string' ? { created_at: episode.created_at } : {})
    }];
  });
}

function interleaveAndDedupe(mem0Items: RecallItem[], graphitiItems: RecallItem[]) {
  const merged: RecallItem[] = [];
  const seen = new Set<string>();
  const max = Math.max(mem0Items.length, graphitiItems.length);
  for (let i = 0; i < max; i++) {
    for (const item of [mem0Items[i], graphitiItems[i]]) {
      if (!item) continue;
      const key = normalizeMemoryText(item.text);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }
  return merged;
}

function recallIntentFromBackend(backend: 'm' | 'g' | 'b' | 'n'): RecallIntent {
  if (backend === 'm') return { include_mem0: true, include_graphiti: false, expected_types: ['preference', 'user_profile'], reason: 'Letter intent selected Mem0.' };
  if (backend === 'g') return { include_mem0: false, include_graphiti: true, expected_types: ['project_config', 'procedure', 'decision', 'bug_root_cause', 'entity_fact'], reason: 'Letter intent selected Graphiti.' };
  if (backend === 'b') return { include_mem0: true, include_graphiti: true, expected_types: [], reason: 'Letter intent selected both backends.' };
  return { include_mem0: false, include_graphiti: false, expected_types: [], reason: 'Letter intent selected no useful memory.' };
}

export function graphitiNodeBudgetForIntent(intent: RecallIntent) {
  if (!intent.include_graphiti) return 0;
  return intent.expected_types.some((type) => GRAPHITI_NODE_RECALL_TYPES.has(type)) ? MAX_GRAPHITI_RECALL_NODES : 0;
}

export function createParallelIntentRecallRoute(query: string, intent: RecallIntent) {
  const maxGraphitiNodes = graphitiNodeBudgetForIntent(intent);
  return {
    searched_backends: ['mem0', 'graphiti'],
    included_backends: [intent.include_mem0 ? 'mem0' : null, intent.include_graphiti ? 'graphiti' : null].filter(Boolean),
    intent_status: 'used',
    reason: PARALLEL_INTENT_RECALL_REASON,
    intent_reason: intent.reason,
    query_for_mem0: query,
    query_for_graphiti: query,
    expected_types: intent.expected_types,
    entities: [],
    budget: {
      max_mem0_results: MAX_MEM0_RECALL_RESULTS,
      max_graphiti_facts: MAX_GRAPHITI_RECALL_FACTS,
      max_graphiti_nodes: maxGraphitiNodes
    }
  };
}

export function createMcpServer() {
  const server = new McpServer({ name: 'hippo', version: '0.1.0' });

  server.registerTool('classify_memory', { description: 'Classify candidate memory with a dedicated LLM and deterministic storage policy.', inputSchema: ClassifyToolInputSchema.shape }, async (input) => {
    const parsed = ClassifyToolInputSchema.parse(input);
    const raw_decision = await memoryClassifier.classifyMemory(classifierInput(parsed));
    const validated_decision = validateDecision(raw_decision);
    return text({ raw_decision, validated_decision, would_store: validated_decision.decision === 'store' && validated_decision.backend !== 'none' });
  });

  server.registerTool('remember', { description: 'Classify and store durable memory to Mem0 and/or Graphiti, hiding backend selection.', inputSchema: RememberInputSchema.shape }, async (input) => {
    const parsed = RememberInputSchema.parse(input);
    const raw = await memoryClassifier.classifyMemory(classifierInput(parsed));
    let decision = validateDecision(raw);
    if (parsed.force && (decision.decision === 'ask' || decision.decision === 'skip') && decision.sensitivity !== 'secret' && decision.type !== 'secret' && decision.canonical_memory) {
      decision = { ...decision, decision: 'store' };
    }
    if (decision.decision === 'skip') return text({ status: 'skipped', reason: decision.reason, raw_decision: raw, validated_decision: decision });
    if (decision.decision === 'ask') return text({ status: 'needs_confirmation', reason: decision.reason, raw_decision: raw, validated_decision: decision });
    if (decision.decision !== 'store') return text({ status: decision.decision, reason: decision.reason, raw_decision: raw, validated_decision: decision });
    const writes: Record<string, unknown> = {};
    if (decision.backend === 'mem0' || decision.backend === 'both') writes.mem0 = await mem0.remember(decision, parsed.project_id, parsed.scope);
    if (decision.backend === 'graphiti' || decision.backend === 'both') writes.graphiti = await graphiti.remember(decision, parsed.project_id, parsed.scope);
    return text({ status: 'stored', raw_decision: raw, validated_decision: decision, writes });
  });

  server.registerTool('recall', { description: 'Route a memory query, search selected backends, and return a compact memory brief.', inputSchema: RecallInputSchema.shape }, async (input) => {
    const parsed = RecallInputSchema.parse(input);
    const sources: Array<{ backend: string; id: string; content: string }> = [];
    const raw: Record<string, unknown> = {};
    const backend_errors: Record<string, string> = {};
    const mem0Controller = new AbortController();
    const graphitiController = new AbortController();
    const intentPromise = config.recallIntentMode === 'json'
      ? recallClassifier.classifyRecallIntent({ query: parsed.query, scope: parsed.scope, project_id: parsed.project_id, budget_tokens: parsed.budget_tokens })
      : recallClassifier.classifyRecallBackend({ q: parsed.query }).then(recallIntentFromBackend);
    const graphitiPromise = intentPromise.then(
      (intent) => graphiti.recall(parsed.query, parsed.project_id, MAX_GRAPHITI_RECALL_FACTS, graphitiNodeBudgetForIntent(intent), graphitiController.signal),
      () => graphiti.recall(parsed.query, parsed.project_id, MAX_GRAPHITI_RECALL_FACTS, 0, graphitiController.signal)
    );
    const { mem0Result, graphitiResult, intentResult, ignored_backends } = await settleRecallResults(
      {
        promise: mem0.recall(parsed.query, MAX_MEM0_RECALL_RESULTS, parsed.project_id, parsed.scope, mem0Controller.signal),
        abort: () => mem0Controller.abort(),
        hasResults: (value) => extractMem0Items(value).length > 0
      },
      {
        promise: graphitiPromise,
        abort: () => graphitiController.abort(),
        hasResults: (value) => extractGraphitiItems(value).length > 0
      },
      intentPromise
    );
    const intent = intentResult.status === 'fulfilled' ? intentResult.value : { include_mem0: true, include_graphiti: true, expected_types: [], reason: `Fallback: recall intent failed: ${String(intentResult.reason)}` };
    const route = createParallelIntentRecallRoute(parsed.query, intent);
    if (mem0Result?.status === 'fulfilled') raw.mem0 = filterMem0Results(mem0Result.value, parsed.project_id, parsed.scope);
    else if (mem0Result?.status === 'rejected') backend_errors.mem0 = String(mem0Result.reason);
    if (graphitiResult?.status === 'fulfilled') raw.graphiti = graphitiResult.value;
    else if (graphitiResult?.status === 'rejected') backend_errors.graphiti = String(graphitiResult.reason);
    const includeMem0 = route.included_backends.includes('mem0');
    const includeGraphiti = route.included_backends.includes('graphiti');
    const includedItems = interleaveAndDedupe(includeMem0 ? extractMem0Items(raw.mem0) : [], includeGraphiti ? extractGraphitiItems(raw.graphiti) : []).slice(0, 8);
    for (const item of includedItems) sources.push({ backend: item.backend, id: item.id, content: item.text });
    const memory_brief = includedItems.map((item) => `- ${item.text}`);
    return text({ memory_brief, sources, route: { ...route, ignored_backends }, backend_errors, ...(parsed.debug ? { raw_results: raw } : {}) });
  });

  server.registerTool('dream_review', { description: 'Review memory cleanup candidates and save a pending two-step dream plan without mutating backends.', inputSchema: DreamReviewInputSchema.shape }, async (input) => {
    const parsed = DreamReviewInputSchema.parse(input);
    const backend_errors: Record<string, string> = {};
    const warnings = ['Mem0 is not included in the 24-hour dream scan yet because the current Mem0 MCP search filter contract does not reliably support project-scoped listing.'];
    let memories: DreamMemory[] = [];
    try { memories = extractGraphitiEpisodeMemories(await graphiti.getEpisodes(parsed.project_id, parsed.limit)); }
    catch (e) { backend_errors.graphiti = String(e); }
    const review = buildDreamReview(memories, parsed);
    review.warnings.push(...warnings);
    await saveDreamReview(review);
    return text({ ...review, backend_errors });
  });

  server.registerTool('dream_apply', { description: 'Apply selected actions from a saved dream_review after explicit confirmation.', inputSchema: DreamApplyInputSchema.shape }, async (input) => {
    const parsed = DreamApplyInputSchema.parse(input);
    const review = await loadDreamReview(parsed.review_id);
    const deduped = dedupeDreamEpisodeDeletes(selectDreamActions(review, parsed));
    const actions = deduped.selected;
    const applied: Array<{ action_id: string; result: unknown }> = [];
    const skipped: Array<{ action_id: string; reason: string }> = [...deduped.skipped];
    const errors: Array<{ action_id: string; error: string }> = [];

    for (const action of actions) {
      try {
        if (action.kind === 'delete_graphiti_episode') {
          const uuid = action.episode_ids?.[0];
          if (!uuid) throw new Error('Missing Graphiti episode UUID.');
          applied.push({ action_id: action.id, result: await graphiti.deleteEpisode(uuid) });
        } else if (action.kind === 'report_only') {
          skipped.push({ action_id: action.id, reason: 'Report-only action has no mutation to apply.' });
        } else {
          const kind: DreamAction['kind'] = action.kind;
          skipped.push({ action_id: action.id, reason: `Action kind ${kind} is not executable yet.` });
        }
      } catch (e) {
        errors.push({ action_id: action.id, error: String(e) });
      }
    }

    if (!errors.length) await markDreamReviewApplied(review);
    return text({ review_id: review.id, status: errors.length ? (applied.length ? 'partially_applied' : 'failed') : 'applied', applied, skipped, errors });
  });

  server.registerTool('amnesia', { description: 'Safely preview and forget topic-related memories through Hippo without direct Mem0 or Graphiti client access.', inputSchema: AmnesiaInputSchema.shape }, async (input) => {
    const parsed = AmnesiaInputSchema.parse(input);
    if (parsed.mode === 'preview') {
      const backend_errors: Record<string, string> = {};
      let mem0Candidates: AmnesiaCandidate[] = [];
      let graphitiFactCandidates: AmnesiaCandidate[] = [];
      let graphitiContext: unknown = null;
      try { mem0Candidates = extractMem0AmnesiaCandidates(await mem0.searchForAmnesia(parsed.topic, parsed.max_mem0, parsed.project_id, parsed.scope)); }
      catch (e) { backend_errors.mem0 = String(e); }
      try {
        const graphitiResult = await graphiti.searchForAmnesia(parsed.topic, parsed.project_id, parsed.max_graphiti_facts, parsed.max_graphiti_nodes);
        graphitiFactCandidates = extractGraphitiFactAmnesiaCandidates(graphitiResult);
        graphitiContext = graphitiResult.nodes ?? null;
      } catch (e) { backend_errors.graphiti = String(e); }
      const candidates = [...mem0Candidates, ...graphitiFactCandidates];
      return text({ status: candidates.length ? 'needs_confirmation' : 'not_found', topic: parsed.topic, candidates, graphiti_context: graphitiContext, backend_errors, safety: 'Preview only. Call amnesia again with mode="apply", candidates, and confirm=true to delete exact IDs.' });
    }

    if (!parsed.confirm) throw new Error('amnesia apply requires confirm=true.');
    if (!parsed.candidates?.length) throw new Error('amnesia apply requires at least one candidate.');
    const applied: Array<{ ref: string; backend: string; kind: string; id: string; result: unknown }> = [];
    const errors: Array<{ ref: string; backend: string; kind: string; id: string; error: string }> = [];
    for (const candidate of parsed.candidates) {
      try {
        if (candidate.kind === 'mem0_memory') applied.push({ ...candidate, result: await mem0.deleteMemory(candidate.id) });
        else if (candidate.kind === 'graphiti_fact') applied.push({ ...candidate, result: await graphiti.deleteEntityEdge(candidate.id) });
        else if (candidate.kind === 'graphiti_episode') applied.push({ ...candidate, result: await graphiti.deleteEpisode(candidate.id) });
      } catch (e) {
        errors.push({ ...candidate, error: String(e) });
      }
    }
    return text({ status: errors.length ? (applied.length ? 'partially_applied' : 'failed') : 'applied', topic: parsed.topic, applied, errors });
  });

  server.registerTool('health', { description: 'Check router, classifier configuration, and downstream MCP reachability.', inputSchema: {} }, async () => {
    const [g, m] = await Promise.all([graphiti.health(), mem0.health()]);
    const memoryClassifierStatus = { configured: Boolean(config.memoryLlmApiKey && config.memoryLlmBaseUrl && config.memoryLlmModel), base_url: config.memoryLlmBaseUrl ?? null, model: config.memoryLlmModel ?? null };
    const recallClassifierStatus = { configured: Boolean(config.recallLlmApiKey && config.recallLlmBaseUrl && config.recallLlmModel), base_url: config.recallLlmBaseUrl ?? null, model: config.recallLlmModel ?? null, intent_mode: config.recallIntentMode };
    const classifiersConfigured = memoryClassifierStatus.configured && recallClassifierStatus.configured;
    const status = classifiersConfigured && g.ok && m.ok ? 'ok' : (g.ok || m.ok ? 'degraded' : 'error');
    return text({ status, memory_classifier: memoryClassifierStatus, recall_classifier: recallClassifierStatus, graphiti: g, mem0: m });
  });

  return server;
}
