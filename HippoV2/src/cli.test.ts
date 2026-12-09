import assert from 'node:assert/strict';
import test from 'node:test';
import { commandFromArgs } from './cli.js';

test('Wiki CLI shortcuts map to the shared MCP tool surface', () => {
  assert.deepEqual(commandFromArgs(['wiki', 'lint']), { name: 'tool', args: ['wiki_lint', '{}'] });
  assert.deepEqual(commandFromArgs(['wiki', 'source-status', 'source_1']), {
    name: 'tool', args: ['wiki_source_status', '{"source_id":"source_1"}']
  });
  assert.deepEqual(commandFromArgs(['wiki', 'index']), { name: 'tool', args: ['wiki_index_preview', '{}'] });
  assert.deepEqual(commandFromArgs(['wiki', 'index', '--rebuild', '--confirmed']), {
    name: 'tool', args: ['wiki_index_rebuild', '{"confirmed":true}']
  });
  assert.deepEqual(commandFromArgs(['wiki', 'changes']), { name: 'tool', args: ['wiki_changes', '{}'] });
  assert.deepEqual(commandFromArgs(['wiki', 'next']), { name: 'tool', args: ['wiki_maintenance_next', '{}'] });
});
