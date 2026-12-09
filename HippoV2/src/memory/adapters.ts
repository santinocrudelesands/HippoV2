import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import type { CanonicalMemoryMetadata } from './schema.js';
import type { BackendSearchResult, GraphitiAdapter, Mem0Adapter, MemoryBackendAdapters, RecallInput } from './runtime.js';

export type McpToolCaller = (
  url: string,
  name: string,
  args: Record<string, unknown>,
  headers?: Record<string, string>
) => Promise<unknown>;

export type HippoV2Config = {
  memoryHome: string;
  wikiTimeDecayPolicyPath?: string;
  recallRankingPolicyPath?: string;
  mem0?: { url: string; apiKey: string };
  graphiti?: { url: string };
};

type ConfigOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  dotenv?: string;
};

export function parseDotEnv(content: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/u.exec(line);
    if (!match || match[1] === undefined || match[2] === undefined) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/u, '').trim();
    }
    values[match[1]] = value;
  }
  return values;
}

function configured(env: NodeJS.ProcessEnv, dotenv: Record<string, string>, name: string): string | undefined {
  const processValue = env[name]?.trim();
  if (processValue) return processValue;
  const fileValue = dotenv[name]?.trim();
  return fileValue || undefined;
}

export function loadHippoV2Config(options: ConfigOptions = {}): HippoV2Config {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const dotenv = options.dotenv === undefined
    ? (existsSync(join(cwd, '.env')) ? readFileSync(join(cwd, '.env'), 'utf8') : '')
    : options.dotenv;
  const file = parseDotEnv(dotenv);
  const memoryHome = configured(env, file, 'HIPPO_MEMORY_HOME') ?? '.hippo-memory';
  const mem0Url = configured(env, file, 'HIPPO_MEM0_MCP_URL') ?? configured(env, file, 'MEM0_MCP_URL');
  const mem0ApiKey = configured(env, file, 'HIPPO_MEM0_API_KEY') ?? configured(env, file, 'MEM0_API_KEY');
  const graphitiUrl = configured(env, file, 'HIPPO_GRAPHITI_MCP_URL') ?? configured(env, file, 'GRAPHITI_MCP_URL');
  const wikiTimeDecayPolicyPath = configured(env, file, 'HIPPO_WIKI_TIME_DECAY_POLICY_PATH');
  const recallRankingPolicyPath = configured(env, file, 'HIPPO_RECALL_RANKING_POLICY_PATH');
  return {
    memoryHome,
    ...(wikiTimeDecayPolicyPath ? { wikiTimeDecayPolicyPath } : {}),
    ...(recallRankingPolicyPath ? { recallRankingPolicyPath } : {}),
    ...(mem0Url && mem0ApiKey ? { mem0: { url: mem0Url, apiKey: mem0ApiKey } } : {}),
    ...(graphitiUrl ? { graphiti: { url: graphitiUrl } } : {})
  };
}

export async function callMcpTool(url: string, name: string, args: Record<string, unknown>, headers?: Record<string, string>): Promise<unknown> {
  const client = new Client({ name: 'hippo-v2-downstream', version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: headers ? { headers } : undefined });
  await client.connect(transport);
  try {
    return await client.request({ method: 'tools/call', params: { name, arguments: args } }, CallToolResultSchema);
  } finally {
    await transport.close();
  }
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function payload(result: unknown): unknown {
  const response = object(result);
  if (response?.isError === true) throw new Error('Downstream MCP tool reported an error.');
  const content = Array.isArray(response?.content) ? response.content : [];
  const text = content.flatMap((item) => {
    const value = object(item)?.text;
    return typeof value === 'string' ? [value] : [];
  }).join('\n').trim();
  if (!text) return result;
  let parsed: unknown;
  try { parsed = JSON.parse(text) as unknown; } catch { return text; }
  const error = stringValue(object(parsed)?.error);
  if (error) throw new Error(`Downstream MCP tool reported an error: ${error.slice(0, 240)}`);
  return parsed;
}

function recordList(value: unknown, keys: string[]): Record<string, unknown>[] {
  const root = object(value);
  for (const key of keys) {
    const candidate = root?.[key];
    if (Array.isArray(candidate)) return candidate.flatMap((item) => object(item) ? [item] : []);
  }
  return Array.isArray(value) ? value.flatMap((item) => object(item) ? [item] : []) : [];
}

function stringList(value: unknown, keys: string[]): string[] {
  const root = object(value);
  for (const key of keys) {
    const candidate = root?.[key];
    if (Array.isArray(candidate)) return candidate.flatMap((item) => stringValue(item) ? [item] : []);
  }
  return recordList(value, ['results', 'memories', 'data']).flatMap((item) => {
    const id = stringValue(item.id);
    return id ? [id] : [];
  });
}

function memoryIdsForCanonical(value: unknown, canonicalId: string): string[] {
  return recordList(value, ['results', 'memories', 'data']).flatMap((item) => {
    const matchesCanonicalId = stringValue(item.canonical_id) === canonicalId || stringValue(metadataFrom(item).canonical_id) === canonicalId;
    const id = stringValue(item.id) ?? stringValue(item.memory_id);
    return matchesCanonicalId && id ? [id] : [];
  });
}

function eventMemoryIds(value: unknown): string[] {
  const root = object(value);
  if (!root) return [];
  return ['linked_memory_ids', 'memory_ids', 'ids']
    .flatMap((key) => Array.isArray(root[key]) ? root[key].flatMap((item) => stringValue(item) ? [item] : []) : []);
}

async function pause(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

function metadataFrom(result: Record<string, unknown>): Record<string, unknown> {
  return object(result.metadata) ?? {};
}

function mapResult(result: Record<string, unknown>): BackendSearchResult | undefined {
  const metadata = metadataFrom(result);
  const id = stringValue(result.id) ?? stringValue(result.uuid) ?? stringValue(result.memory_id);
  const content = stringValue(result.content) ?? stringValue(result.memory) ?? stringValue(result.fact) ?? stringValue(result.text) ?? stringValue(result.name);
  if (!id || !content) return undefined;
  const canonicalId = stringValue(result.canonical_id) ?? stringValue(metadata.canonical_id);
  // Never manufacture authority metadata from the caller's query constraints.
  const scope = stringValue(result.scope) ?? stringValue(metadata.scope);
  const projectId = stringValue(result.project_id) ?? stringValue(metadata.project_id)
    ?? stringValue(result.group_id) ?? stringValue(metadata.group_id);
  const rawScore = object(result.score_details) ?? object(metadata.score_details);
  const bounded = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : undefined;
  const relevance = bounded(rawScore?.graphiti_relevance);
  const retention = bounded(rawScore?.retention);
  const finalScore = bounded(rawScore?.final_score);
  const policyVersion = stringValue(rawScore?.policy_version);
  const temporalMode: 'current' | 'historical' | undefined = rawScore?.temporal_mode === 'historical' ? 'historical' : rawScore?.temporal_mode === 'current' ? 'current' : undefined;
  const ageDays = typeof rawScore?.age_days === 'number' && Number.isFinite(rawScore.age_days) && rawScore.age_days >= 0 ? rawScore.age_days : undefined;
  const scoreDetails = policyVersion && temporalMode && relevance !== undefined && retention !== undefined && finalScore !== undefined
    ? { policy_version: policyVersion, temporal_mode: temporalMode, graphiti_relevance: relevance, retention, final_score: finalScore, ...(ageDays === undefined ? {} : { age_days: ageDays }) }
    : undefined;
  return {
    id,
    content,
    ...(canonicalId ? { canonical_id: canonicalId } : {}),
    ...(scope ? { scope: scope as CanonicalMemoryMetadata['scope'] } : {}),
    ...(projectId ? { project_id: projectId } : {}),
    ...(scoreDetails ? { score_details: scoreDetails } : {})
  };
}

function graphitiMemoryType(memoryType: CanonicalMemoryMetadata['memory_type']): string {
  switch (memoryType) {
    case 'preference':
    case 'profile': return 'preference';
    case 'procedure':
    case 'workflow': return 'procedure';
    case 'architecture_decision': return 'decision';
    case 'configuration': return 'project_config';
    case 'bug_root_cause': return 'bug_root_cause';
    case 'temporary': return 'temporary_tool_output';
    default: return 'entity_fact';
  }
}


export class Mem0McpAdapter implements Mem0Adapter {
  constructor(private readonly url: string, private readonly apiKey: string, private readonly call: McpToolCaller = callMcpTool) {}

  private headers(): Record<string, string> { return { Authorization: `Bearer ${this.apiKey}` }; }

  async add(input: { canonical_id: string; content: string; metadata: CanonicalMemoryMetadata }): Promise<{ ids: string[] }> {
    let result = payload(await this.call(this.url, 'add_memory', {
      text: input.content,
      metadata: {
        canonical_id: input.canonical_id,
        source: 'hippo-v2',
        scope: input.metadata.scope,
        project_id: input.metadata.project_id,
        memory_type: input.metadata.memory_type
      },
      source: 'hippo-v2'
    }, this.headers()));
    let ids = stringList(result, ['ids', 'memory_ids']);
    const eventId = stringValue(object(result)?.event_id);
    if (ids.length === 0 && eventId) {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        result = payload(await this.call(this.url, 'get_event_status', { event_id: eventId }, this.headers()));
        const status = stringValue(object(result)?.status)?.toUpperCase();
        if (status === 'FAILED' || status === 'CANCELLED') throw new Error(`Mem0 add_memory event ${eventId} ${status.toLowerCase()}.`);
        ids = eventMemoryIds(result);
        if (ids.length === 0 && status === 'SUCCEEDED') {
          const memories = payload(await this.call(this.url, 'get_memories', {
            filters: { metadata: { canonical_id: input.canonical_id } },
            source: 'hippo-v2'
          }, this.headers()));
          ids = memoryIdsForCanonical(memories, input.canonical_id);
        }
        if (ids.length > 0) break;
        if (attempt < 119) await pause(500);
      }
    }
    if (ids.length === 0) throw new Error('Mem0 add_memory response did not include a memory ID.');
    return { ids };
  }

  async search(query: string, context: RecallInput): Promise<BackendSearchResult[]> {
    const filters = context.project_id ? { metadata: { project_id: context.project_id } } : context.scope ? { metadata: { scope: context.scope } } : undefined;
    const result = payload(await this.call(this.url, 'search_memories', {
      query,
      top_k: context.max_sources ?? 10,
      threshold: 0.1,
      rerank: false,
      source: 'hippo-v2',
      ...(filters ? { filters } : {})
    }, this.headers()));
    return recordList(result, ['results', 'memories', 'data']).flatMap((item) => {
      const mapped = mapResult(item);
      return mapped ? [mapped] : [];
    });
  }

  async delete(ids: string[]): Promise<void> {
    await Promise.all(ids.map(async (memory_id) => { await this.call(this.url, 'delete_memory', { memory_id }, this.headers()); }));
  }
}

export class GraphitiMcpAdapter implements GraphitiAdapter {
  constructor(
    private readonly url: string,
    private readonly call: McpToolCaller = callMcpTool,
    private readonly refRecovery = { attempts: 30, delayMs: 1000 }
  ) {}

  async add(input: { canonical_id: string; content: string; metadata: CanonicalMemoryMetadata }): Promise<{ episode_ids: string[]; fact_ids: string[] }> {
    const sourceDescription = `hippo-v2 canonical memory ${input.canonical_id}`;
    const groupId = input.metadata.project_id ?? input.metadata.scope;
    payload(await this.call(this.url, 'add_memory', {
      name: input.metadata.title,
      episode_body: input.content,
      source: 'text',
      source_description: sourceDescription,
      group_id: groupId,
      reference_time: input.metadata.updated_at,
      memory_type: graphitiMemoryType(input.metadata.memory_type),
      custom_extraction_instructions: 'Extract concise facts in English only. Preserve exact IDs, command names, file paths, project names, and marker tokens unchanged.'
    }));
    return this.recoverRefs(groupId, sourceDescription, input.content, input.metadata.title);
  }

  async search(query: string, context: RecallInput): Promise<BackendSearchResult[]> {
    const result = payload(await this.call(this.url, 'search_memory_facts', {
      query,
      group_ids: context.project_id ? [context.project_id] : context.scope && context.scope !== 'global' ? [context.scope] : undefined,
      max_facts: context.max_sources ?? 10,
      temporal_mode: context.temporal_mode ?? 'current'
    }));
    return recordList(result, ['facts', 'results', 'data']).flatMap((item) => {
      const mapped = mapResult(item);
      return mapped ? [mapped] : [];
    });
  }

  private async recoverRefs(groupId: string, sourceDescription: string, content: string, title: string): Promise<{ episode_ids: string[]; fact_ids: string[] }> {
    for (let attempt = 0; attempt < this.refRecovery.attempts; attempt += 1) {
      if (attempt > 0) await pause(this.refRecovery.delayMs);
      const episodes = payload(await this.call(this.url, 'get_episodes', { group_ids: [groupId], max_episodes: 50 }));
      const episodeIds = recordList(episodes, ['episodes']).flatMap((episode) => {
        const id = stringValue(episode.uuid);
        if (!id) return [];
        if (stringValue(episode.source_description) === sourceDescription) return [id];
        if (stringValue(episode.content) === content && stringValue(episode.name) === title) return [id];
        return [];
      });
      if (episodeIds.length === 0) continue;
      const provenance = payload(await this.call(this.url, 'get_episode_entities', { episode_uuids: episodeIds }));
      const factIds = recordList(provenance, ['edges', 'facts']).flatMap((edge) => stringValue(edge.uuid) ? [stringValue(edge.uuid) as string] : []);
      if (factIds.length === 0) continue;
      return { episode_ids: episodeIds, fact_ids: factIds };
    }
    return { episode_ids: [], fact_ids: [] };
  }

  async delete(refs: { episode_ids: string[]; fact_ids: string[] }): Promise<void> {
    await Promise.all(refs.fact_ids.map(async (uuid) => { payload(await this.call(this.url, 'delete_entity_edge', { uuid })); }));
    await Promise.all(refs.episode_ids.map(async (uuid) => { payload(await this.call(this.url, 'delete_episode', { uuid })); }));
  }
}

export function createMemoryBackendAdapters(config: HippoV2Config): MemoryBackendAdapters {
  return {
    ...(config.mem0 ? { mem0: new Mem0McpAdapter(config.mem0.url, config.mem0.apiKey) } : {}),
    ...(config.graphiti ? { graphiti: new GraphitiMcpAdapter(config.graphiti.url) } : {})
  };
}
