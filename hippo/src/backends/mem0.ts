import { callMcpTool } from '../mcp-client.js';
import type { MemoryDecision } from '../schemas.js';

export class Mem0Backend {
  constructor(private url: string, private apiKey?: string) {}
  private headers() { return this.apiKey ? { Authorization: `Token ${this.apiKey}` } : undefined; }
  async remember(d: MemoryDecision, projectId: string | undefined, scope: string) {
    return callMcpTool(this.url, 'add_memory', { text: d.canonical_memory, metadata: { source: 'hippo', type: d.type, scope, project_id: projectId, dedupe_key: d.dedupe_key }, source: 'hippo' }, this.headers());
  }
  async recall(query: string, max: number, projectId: string | undefined, scope: string, signal?: AbortSignal) {
    const filters = { metadata: projectId ? { project_id: projectId } : { scope } };
    return callMcpTool(this.url, 'search_memories', { query, top_k: max, threshold: 0.1, rerank: false, source: 'hippo', filters }, this.headers(), signal);
  }
  async searchForAmnesia(query: string, max: number, projectId: string | undefined, scope: string) {
    const filters = { metadata: projectId ? { project_id: projectId } : { scope } };
    return callMcpTool(this.url, 'search_memories', { query, top_k: max, threshold: 0.0, rerank: true, source: 'hippo', filters }, this.headers());
  }
  async deleteMemory(memoryId: string) {
    return callMcpTool(this.url, 'delete_memory', { memory_id: memoryId }, this.headers());
  }
  async health() { try { return { ok: true, configured_api_key: Boolean(this.apiKey), result: await callMcpTool(this.url, 'list_entities', {}, this.headers()) }; } catch (e) { return { ok: false, configured_api_key: Boolean(this.apiKey), error: String(e) }; } }
}
