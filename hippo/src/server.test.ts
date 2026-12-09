import assert from 'node:assert/strict';
import test from 'node:test';
import { settleRecallResults } from './recall.js';
import { createParallelIntentRecallRoute, extractGraphitiEpisodeMemories, extractGraphitiFactAmnesiaCandidates, extractMem0AmnesiaCandidates, graphitiNodeBudgetForIntent } from './server.js';

function controlled<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

test('parallel intent recall route searches both backends but includes selected backends', () => {
  const query = 'OpenCode memory-router behavior';
  const route = createParallelIntentRecallRoute(query, { include_mem0: false, include_graphiti: true, expected_types: ['project_config'], reason: 'Project configuration query.' });

  assert.deepEqual(route.searched_backends, ['mem0', 'graphiti']);
  assert.deepEqual(route.included_backends, ['graphiti']);
  assert.equal(route.intent_status, 'used');
  assert.equal(route.reason, 'Speculative parallel recall: searched both backends while LLM classified which results to include.');
  assert.equal(route.intent_reason, 'Project configuration query.');
  assert.equal(route.query_for_mem0, query);
  assert.equal(route.query_for_graphiti, query);
  assert.deepEqual(route.expected_types, ['project_config']);
  assert.equal(route.budget.max_mem0_results, 5);
  assert.equal(route.budget.max_graphiti_facts, 5);
  assert.equal(route.budget.max_graphiti_nodes, 3);
});

test('Graphiti node recall is enabled only for project and entity intent types', () => {
  assert.equal(graphitiNodeBudgetForIntent({ include_mem0: false, include_graphiti: true, expected_types: ['procedure'], reason: 'Procedure query.' }), 3);
  assert.equal(graphitiNodeBudgetForIntent({ include_mem0: true, include_graphiti: true, expected_types: ['preference'], reason: 'Preference query.' }), 0);
  assert.equal(graphitiNodeBudgetForIntent({ include_mem0: true, include_graphiti: false, expected_types: ['procedure'], reason: 'Mem0 only.' }), 0);
  assert.equal(graphitiNodeBudgetForIntent({ include_mem0: true, include_graphiti: true, expected_types: [], reason: 'Broad query.' }), 0);
});

test('parallel intent recall route can include neither backend', () => {
  const route = createParallelIntentRecallRoute('anything', { include_mem0: false, include_graphiti: false, expected_types: [], reason: 'No memory needed.' });

  assert.deepEqual(route.included_backends, []);
  assert.equal(route.intent_reason, 'No memory needed.');
});

test('settle recall results aborts Graphiti after selected Mem0 returns results', async () => {
  const mem0 = controlled<string>();
  const graphiti = controlled<string>();
  let abortedGraphiti = false;

  mem0.resolve('mem0');
  const result = await settleRecallResults(
    { promise: mem0.promise, abort: () => {}, hasResults: (value) => value.length > 0 },
    { promise: graphiti.promise, abort: () => { abortedGraphiti = true; }, hasResults: (value) => value.length > 0 },
    Promise.resolve({ include_mem0: true, include_graphiti: false, expected_types: ['preference'], reason: 'Preference query.' })
  );

  assert.equal(result.intentResult.status, 'fulfilled');
  assert.equal(result.mem0Result?.status, 'fulfilled');
  assert.equal(result.mem0Result?.status === 'fulfilled' ? result.mem0Result.value : null, 'mem0');
  assert.equal(result.graphitiResult, undefined);
  assert.deepEqual(result.ignored_backends, ['graphiti']);
  assert.equal(abortedGraphiti, true);
});

test('settle recall results aborts Mem0 after selected Graphiti returns results', async () => {
  const mem0 = controlled<string>();
  const graphiti = controlled<string>();
  let abortedMem0 = false;

  graphiti.resolve('graphiti');
  const result = await settleRecallResults(
    { promise: mem0.promise, abort: () => { abortedMem0 = true; }, hasResults: (value) => value.length > 0 },
    { promise: graphiti.promise, abort: () => {}, hasResults: (value) => value.length > 0 },
    Promise.resolve({ include_mem0: false, include_graphiti: true, expected_types: ['project_config'], reason: 'Project query.' })
  );

  assert.equal(result.intentResult.status, 'fulfilled');
  assert.equal(result.mem0Result, undefined);
  assert.equal(result.graphitiResult?.status, 'fulfilled');
  assert.equal(result.graphitiResult?.status === 'fulfilled' ? result.graphitiResult.value : null, 'graphiti');
  assert.deepEqual(result.ignored_backends, ['mem0']);
  assert.equal(abortedMem0, true);
});

test('settle recall results falls back to both backends when intent fails', async () => {
  const result = await settleRecallResults(
    { promise: Promise.resolve('mem0'), abort: () => {}, hasResults: (value) => value.length > 0 },
    { promise: Promise.resolve('graphiti'), abort: () => {}, hasResults: (value) => value.length > 0 },
    Promise.reject(new Error('classifier unavailable'))
  );

  assert.equal(result.intentResult.status, 'rejected');
  assert.equal(result.mem0Result?.status, 'fulfilled');
  assert.equal(result.graphitiResult?.status, 'fulfilled');
});

test('settle recall results falls back to other backend when selected backend is empty', async () => {
  const result = await settleRecallResults(
    { promise: Promise.resolve(''), abort: () => {}, hasResults: (value) => value.length > 0 },
    { promise: Promise.resolve('graphiti'), abort: () => {}, hasResults: (value) => value.length > 0 },
    Promise.resolve({ include_mem0: true, include_graphiti: false, expected_types: ['preference'], reason: 'Preference query.' })
  );

  assert.equal(result.mem0Result?.status, 'fulfilled');
  assert.equal(result.graphitiResult?.status, 'fulfilled');
  assert.deepEqual(result.ignored_backends, []);
});

test('extractGraphitiEpisodeMemories handles structuredContent result wrapper', () => {
  const memories = extractGraphitiEpisodeMemories({
    structuredContent: {
      result: {
        episodes: [
          { uuid: 'episode-a', content: 'diagnostic marker', created_at: '2026-07-13T00:00:00.000Z' }
        ]
      }
    }
  });

  assert.deepEqual(memories, [{ backend: 'graphiti', id: 'episode-a', content: 'diagnostic marker', episode_ids: ['episode-a'], created_at: '2026-07-13T00:00:00.000Z' }]);
});

test('extractMem0AmnesiaCandidates maps search results to safe delete candidates', () => {
  const candidates = extractMem0AmnesiaCandidates({
    structuredContent: {
      results: [
        { id: 'mem-a', memory: 'User hates cucumber ice cream.' }
      ]
    }
  });

  assert.deepEqual(candidates, [{ ref: 'M1', kind: 'mem0_memory', backend: 'mem0', id: 'mem-a', summary: 'User hates cucumber ice cream.' }]);
});

test('extractGraphitiFactAmnesiaCandidates requires exact fact UUIDs', () => {
  const candidates = extractGraphitiFactAmnesiaCandidates({
    facts: {
      structuredContent: {
        result: {
          facts: [
            { uuid: 'edge-a', fact: 'Project uses Hippo for memory routing.' },
            { fact: 'Missing UUID should not be deletable.' }
          ]
        }
      }
    }
  });

  assert.deepEqual(candidates, [{ ref: 'G1', kind: 'graphiti_fact', backend: 'graphiti', id: 'edge-a', summary: 'Project uses Hippo for memory routing.' }]);
});
