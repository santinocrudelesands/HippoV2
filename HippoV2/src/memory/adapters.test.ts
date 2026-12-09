import assert from 'node:assert/strict';
import test from 'node:test';
import { GraphitiMcpAdapter, Mem0McpAdapter, loadHippoV2Config, parseDotEnv } from './adapters.js';
import type { CanonicalMemoryMetadata } from './schema.js';

const metadata: CanonicalMemoryMetadata = {
  id: 'mem_001',
  title: 'Concise replies',
  scope: 'global',
  visibility: 'private',
  memory_type: 'preference',
  status: 'active',
  review_state: 'approved',
  confidence: 'strong',
  created_at: '2026-07-17T00:00:00.000Z',
  updated_at: '2026-07-17T00:00:00.000Z',
  source_refs: ['explicit:user'],
  backend_refs: { mem0: [], graphiti: { episode_ids: [], fact_ids: [] } },
  authority: 'mem0', operation_state: 'completed', hippo_managed: true,
  supersedes: [],
  superseded_by: []
};

test('dotenv parsing preserves explicit process environment and only uses supported keys', () => {
  assert.deepEqual(parseDotEnv('HIPPO_MEM0_MCP_URL=https://mcp.mem0.ai/mcp\n# comment\nIGNORED=value\n'), {
    HIPPO_MEM0_MCP_URL: 'https://mcp.mem0.ai/mcp',
    IGNORED: 'value'
  });
  const config = loadHippoV2Config({
    env: {
      HIPPO_MEMORY_HOME: '/process-memory',
      HIPPO_MEM0_MCP_URL: 'https://process.mem0.example/mcp',
      HIPPO_MEM0_API_KEY: 'process-token',
      HIPPO_GRAPHITI_MCP_URL: 'http://localhost:8000/mcp',
      HIPPO_WIKI_TIME_DECAY_POLICY_PATH: '/policies/wiki.json',
      HIPPO_RECALL_RANKING_POLICY_PATH: '/policies/recall.json'
    },
    dotenv: 'HIPPO_MEMORY_HOME=/file-memory\nHIPPO_MEM0_MCP_URL=https://file.mem0.example/mcp\n'
  });
  assert.equal(config.memoryHome, '/process-memory');
  assert.equal(config.mem0?.url, 'https://process.mem0.example/mcp');
  assert.equal(config.mem0?.apiKey, 'process-token');
  assert.equal(config.graphiti?.url, 'http://localhost:8000/mcp');
  assert.equal(config.wikiTimeDecayPolicyPath, '/policies/wiki.json');
  assert.equal(config.recallRankingPolicyPath, '/policies/recall.json');
});


test('Mem0 adapter sends canonical IDs and maps add/search MCP responses', async () => {
  const calls: Array<{ url: string; name: string; args: Record<string, unknown>; headers?: Record<string, string> }> = [];
  const adapter = new Mem0McpAdapter('https://mcp.mem0.ai/mcp', 'mem0-secret', async (url, name, args, headers) => {
    calls.push({ url, name, args, headers });
    if (name === 'add_memory') return { content: [{ type: 'text', text: JSON.stringify({ results: [{ id: 'mem0_1' }] }) }] };
    return { content: [{ type: 'text', text: JSON.stringify({ results: [{ id: 'mem0_1', memory: 'The user prefers concise replies.', metadata: { canonical_id: 'mem_001', scope: 'global' } }] }) }] };
  });

  assert.deepEqual(await adapter.add({ canonical_id: 'mem_001', content: 'The user prefers concise replies.', metadata }), { ids: ['mem0_1'] });
  const results = await adapter.search('concise replies', { query: 'concise replies', scope: 'global' });

  assert.equal(calls[0]?.name, 'add_memory');
  assert.deepEqual(calls[0]?.headers, { Authorization: 'Bearer mem0-secret' });
  assert.deepEqual(calls[0]?.args.metadata, { canonical_id: 'mem_001', source: 'hippo-v2', scope: 'global', project_id: undefined, memory_type: 'preference' });
  assert.equal(calls[1]?.name, 'search_memories');
  assert.equal(results[0]?.canonical_id, 'mem_001');
  assert.equal(results[0]?.content, 'The user prefers concise replies.');
});

test('Mem0 adapter resolves an asynchronous add event to its produced memory IDs', async () => {
  const calls: string[] = [];
  const adapter = new Mem0McpAdapter('https://mcp.mem0.ai/mcp', 'mem0-secret', async (_url, name) => {
    calls.push(name);
    if (name === 'add_memory') return { content: [{ type: 'text', text: JSON.stringify({ event_id: 'event_1', status: 'PENDING' }) }] };
    if (name === 'get_event_status') return { content: [{ type: 'text', text: JSON.stringify({ status: 'SUCCEEDED', memory_ids: ['mem0_async_1'] }) }] };
    throw new Error(`Unexpected tool: ${name}`);
  });

  assert.deepEqual(await adapter.add({ canonical_id: 'mem_001', content: 'The user prefers concise replies.', metadata }), { ids: ['mem0_async_1'] });
  assert.deepEqual(calls, ['add_memory', 'get_event_status']);
});

test('Mem0 adapter recovers a projection ID by canonical metadata when an event omits links', async () => {
  const calls: string[] = [];
  let eventChecks = 0;
  const adapter = new Mem0McpAdapter('https://mcp.mem0.ai/mcp', 'mem0-secret', async (_url, name) => {
    calls.push(name);
    if (name === 'add_memory') return { content: [{ type: 'text', text: JSON.stringify({ event_id: 'event_2', status: 'PENDING' }) }] };
    if (name === 'get_event_status') {
      eventChecks += 1;
      return { content: [{ type: 'text', text: JSON.stringify(eventChecks === 1 ? { status: 'SUCCEEDED', results: [] } : { status: 'FAILED' }) }] };
    }
    if (name === 'get_memories') return { content: [{ type: 'text', text: JSON.stringify({ memories: [{ id: 'mem0_recovered_1', metadata: { canonical_id: 'mem_001' } }] }) }] };
    throw new Error(`Unexpected tool: ${name}`);
  });

  assert.deepEqual(await adapter.add({ canonical_id: 'mem_001', content: 'The user prefers concise replies.', metadata }), { ids: ['mem0_recovered_1'] });
  assert.deepEqual(calls, ['add_memory', 'get_event_status', 'get_memories']);
});

test('Mem0 adapter ignores nested linked memory IDs when recovering async add refs', async () => {
  const calls: string[] = [];
  const adapter = new Mem0McpAdapter('https://mcp.mem0.ai/mcp', 'mem0-secret', async (_url, name) => {
    calls.push(name);
    if (name === 'add_memory') return { content: [{ type: 'text', text: JSON.stringify({ event_id: 'event_3', status: 'PENDING' }) }] };
    if (name === 'get_event_status') return { content: [{ type: 'text', text: JSON.stringify({ status: 'SUCCEEDED', results: [{ linked_memory_ids: ['related_old_1', 'related_old_2'] }] }) }] };
    if (name === 'get_memories') return { content: [{ type: 'text', text: JSON.stringify({ memories: [{ id: 'mem0_canonical_1', metadata: { canonical_id: 'mem_001' } }] }) }] };
    throw new Error(`Unexpected tool: ${name}`);
  });

  assert.deepEqual(await adapter.add({ canonical_id: 'mem_001', content: 'The user prefers concise replies.', metadata }), { ids: ['mem0_canonical_1'] });
  assert.deepEqual(calls, ['add_memory', 'get_event_status', 'get_memories']);
});

test('Graphiti adapter queues memory without forcing an episode UUID, recovers refs, and maps ranked fact search results', async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const adapter = new GraphitiMcpAdapter('http://localhost:8000/mcp', async (_url, name, args) => {
    calls.push({ name, args });
    if (name === 'add_memory') return { content: [{ type: 'text', text: JSON.stringify({ message: 'queued' }) }] };
    if (name === 'get_episodes') return { content: [{ type: 'text', text: JSON.stringify({ episodes: [{ uuid: 'episode_1', name: metadata.title, content: 'Hippo V2 uses canonical Markdown.', source_description: 'hippo-v2 canonical memory mem_001' }] }) }] };
    if (name === 'get_episode_entities') return { content: [{ type: 'text', text: JSON.stringify({ edges: [{ uuid: 'fact_1' }] }) }] };
    return { content: [{ type: 'text', text: JSON.stringify({ facts: [
      { uuid: 'fact_older', fact: 'Hippo V2 uses local memory.', group_id: 'hippo', score_details: { policy_version: '1', graphiti_relevance: 0.9, retention: 1, final_score: 0.9, temporal_mode: 'current' } },
      { uuid: 'fact_1', fact: 'Hippo V2 uses canonical Markdown.', group_id: 'hippo', score_details: { policy_version: '1', graphiti_relevance: 0.5, retention: 0.2, final_score: 0.1, temporal_mode: 'current' } }
    ] }) }] };
  }, { attempts: 1, delayMs: 0 });

  assert.deepEqual(await adapter.add({ canonical_id: 'mem_001', content: 'Hippo V2 uses canonical Markdown.', metadata: { ...metadata, scope: 'repo', project_id: 'hippo', memory_type: 'architecture_decision' } }), {
    episode_ids: ['episode_1'], fact_ids: ['fact_1']
  });
  const results = await adapter.search('canonical Markdown', { query: 'canonical Markdown', scope: 'repo', project_id: 'hippo' });

  assert.equal(calls[0]?.name, 'add_memory');
  assert.equal(calls[0]?.args.uuid, undefined);
  assert.equal(calls[0]?.args.group_id, 'hippo');
  assert.equal(calls[0]?.args.memory_type, 'decision');
  assert.match(String(calls[0]?.args.custom_extraction_instructions), /English only/u);
  assert.equal(calls[1]?.name, 'get_episodes');
  assert.equal(calls[2]?.name, 'get_episode_entities');
  assert.equal(calls[3]?.name, 'search_memory_facts');
  assert.equal(results[0]?.id, 'fact_older');
  assert.equal(results[0]?.content, 'Hippo V2 uses local memory.');
  assert.equal(results[0]?.project_id, 'hippo');
  assert.equal(results[0]?.score_details?.final_score, 0.9);
  assert.equal(calls[3]?.args.temporal_mode, 'current');
});


test('Graphiti adapter rejects provider error payloads on add, search, and delete', async () => {
  const errorResult = { content: [{ type: 'text', text: JSON.stringify({ error: 'Services not initialized' }) }] };
  const adapter = new GraphitiMcpAdapter('http://localhost:8000/mcp', async () => errorResult);
  await assert.rejects(adapter.add({ canonical_id: 'mem_001', content: 'Test content', metadata }), /Services not initialized/);
  await assert.rejects(adapter.search('test', { query: 'test' }), /Services not initialized/);
  await assert.rejects(adapter.delete({ episode_ids: ['episode_1'], fact_ids: [] }), /Services not initialized/);
});

test('Graphiti search uses the same scope group as a write without project ID', async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const adapter = new GraphitiMcpAdapter('http://localhost:8000/mcp', async (_url, name, args) => {
    calls.push({ name, args });
    return { content: [{ type: 'text', text: JSON.stringify({ facts: [] }) }] };
  });
  await adapter.search('test', { query: 'test', scope: 'repo' });
  assert.deepEqual(calls[0]?.args.group_ids, ['repo']);
});
