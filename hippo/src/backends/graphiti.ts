import { callMcpTool } from '../mcp-client.js';
import type { MemoryDecision } from '../schemas.js';

export function graphitiMemoryType(type: MemoryDecision['type']) {
  if (type === 'temporary') return 'temporary_tool_output';
  if (type === 'user_profile') return 'preference';
  if (type === 'secret' || type === 'unknown') return 'entity_fact';
  return type;
}

export function graphitiRememberArgs(d: MemoryDecision, projectId: string | undefined, scope: string) {
  return {
    name: d.dedupe_key ?? 'hippo',
    episode_body: d.canonical_memory,
    source: 'text',
    source_description: 'hippo',
    group_id: projectId ?? scope,
    reference_time: new Date().toISOString(),
    memory_type: graphitiMemoryType(d.type)
  };
}

export class GraphitiBackend {
  constructor(private url: string) {}
  async remember(d: MemoryDecision, projectId: string | undefined, scope: string) {
    return callMcpTool(this.url, 'add_memory', graphitiRememberArgs(d, projectId, scope));
  }
  async recall(query: string, projectId: string | undefined, maxFacts: number, maxNodes: number, signal?: AbortSignal) {
    const group_ids = projectId ? [projectId] : null;
    const [facts, nodes] = await Promise.all([
      maxFacts > 0 ? callMcpTool(this.url, 'search_memory_facts', { query, group_ids, max_facts: maxFacts }, undefined, signal) : null,
      maxNodes > 0 ? callMcpTool(this.url, 'search_nodes', { query, group_ids, max_nodes: maxNodes }, undefined, signal) : null
    ]);
    return { facts, nodes };
  }
  async searchForAmnesia(query: string, projectId: string | undefined, maxFacts: number, maxNodes: number) {
    const group_ids = projectId ? [projectId] : null;
    const [facts, nodes] = await Promise.all([
      callMcpTool(this.url, 'search_memory_facts', { query, group_ids, max_facts: maxFacts }),
      maxNodes > 0 ? callMcpTool(this.url, 'search_nodes', { query, group_ids, max_nodes: maxNodes }) : null
    ]);
    return { facts, nodes };
  }
  async getEpisodes(projectId: string | undefined, maxEpisodes: number) {
    const group_ids = projectId ? [projectId] : null;
    return callMcpTool(this.url, 'get_episodes', { group_ids, max_episodes: maxEpisodes });
  }
  async deleteEpisode(uuid: string) {
    return callMcpTool(this.url, 'delete_episode', { uuid });
  }
  async deleteEntityEdge(uuid: string) {
    return callMcpTool(this.url, 'delete_entity_edge', { uuid });
  }
  async health() { try { return { ok: true, result: await callMcpTool(this.url, 'get_status', {}) }; } catch (e) { return { ok: false, error: String(e) }; } }
}
