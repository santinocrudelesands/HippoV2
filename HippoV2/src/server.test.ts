import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createHippoMcpServer } from './server.js';
import { resolveMemoryWorkspace } from './memory/workspace.js';

const execFileAsync = promisify(execFile);

test('MCP server exposes and executes the clean-slate memory tools', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-mcp-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const server = createHippoMcpServer({ workspace, config: { memoryHome: workspace.home } });
  const competingServer = "import { createHippoMcpServer } from './src/server.ts'; import { resolveMemoryWorkspace } from './src/memory/workspace.ts'; const home = process.argv[1]; createHippoMcpServer({ workspace: resolveMemoryWorkspace({ env: { HIPPO_MEMORY_HOME: home } }), config: { memoryHome: home } });";
  await assert.rejects(
    execFileAsync(process.execPath, ['--import', 'tsx', '--eval', competingServer, workspace.home]),
    /already locked by another writer/
  );
  const client = new Client({ name: 'hippo-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  const tools = await client.listTools();
  assert.ok(tools.tools.some((tool) => tool.name === 'remember'));
  assert.ok(tools.tools.some((tool) => tool.name === 'recall'));
  assert.ok(tools.tools.some((tool) => tool.name === 'review'));
  assert.ok(tools.tools.some((tool) => tool.name === 'wiki_source_status'));
  assert.ok(tools.tools.some((tool) => tool.name === 'wiki_lint'));
  assert.ok(tools.tools.some((tool) => tool.name === 'wiki_catalog'));
  assert.ok(tools.tools.some((tool) => tool.name === 'wiki_index_preview'));
  assert.ok(tools.tools.some((tool) => tool.name === 'wiki_index_rebuild'));
  assert.ok(tools.tools.some((tool) => tool.name === 'propose_wiki_page'));
  assert.ok(tools.tools.some((tool) => tool.name === 'review_wiki_page'));
  assert.ok(tools.tools.some((tool) => tool.name === 'wiki_changes'));
  assert.ok(tools.tools.some((tool) => tool.name === 'wiki_log_rebuild'));
  assert.ok(tools.tools.some((tool) => tool.name === 'wiki_maintenance_next'));
  assert.ok(!tools.tools.some((tool) => tool.name === 'reinforce_recall_sources'));
  const result = await client.callTool({
    name: 'remember',
    arguments: { content: 'I prefer concise answers.', scope: 'global', source_refs: ['explicit:user'] }
  });
  assert.equal(result.isError, undefined);
  const firstContent = (result as { content: Array<{ type: string; text?: string }> }).content[0];
  assert.equal(firstContent?.type, 'text');
  if (!firstContent || firstContent.type !== 'text' || firstContent.text === undefined) throw new Error('Expected a text MCP response.');
  const rememberPacket = JSON.parse(firstContent.text) as { status: string; canonical_id: string };
  assert.equal(rememberPacket.status, 'stored_with_backend_errors');

  const inactiveMemoryEvidence = await client.callTool({
    name: 'propose_wiki_page',
    arguments: {
      page_id: 'concept_inactive_memory', kind: 'concept', title: 'Inactive memory', body: 'Must not publish.',
      provenance_level: 'authority_backed', evidence_refs: [`memory:${rememberPacket.canonical_id}`], creator: 'test:server'
    }
  });
  assert.equal(inactiveMemoryEvidence.isError, true);

  const recall = await client.callTool({
    name: 'recall',
    arguments: { query: 'concise answers', include_ledger_fallback: true, authorities: ['mem0'] }
  });
  const recallContent = (recall as { content: Array<{ type: string; text?: string }> }).content[0];
  if (!recallContent?.text) throw new Error('Expected a recall response.');
  const recallPacket = JSON.parse(recallContent.text) as { sources: Array<{ backend: string; freshness: string }> };
  assert.equal(recallPacket.sources[0]?.backend, 'ledger');
  assert.equal(recallPacket.sources[0]?.freshness, 'stale_backup');

  const rejected = await client.callTool({
    name: 'propose_memories',
    arguments: { content: 'token: ghp_abcdefghijklmnopqrstuvwxyz1234567890', scope: 'global', source_refs: ['explicit:user'] }
  });
  const rejectedContent = (rejected as { content: Array<{ type: string; text?: string }> }).content[0];
  if (!rejectedContent?.text) throw new Error('Expected a proposal response.');
  assert.equal((JSON.parse(rejectedContent.text) as { status: string }).status, 'rejected');

  const lint = await client.callTool({ name: 'wiki_lint', arguments: {} });
  const lintContent = (lint as { content: Array<{ type: string; text?: string }> }).content[0];
  if (!lintContent?.text) throw new Error('Expected a Wiki lint response.');
  assert.equal((JSON.parse(lintContent.text) as { truncated: boolean }).truncated, false);

  const wikiProposalResult = await client.callTool({
    name: 'propose_wiki_page',
    arguments: {
      page_id: 'concept_server_test', kind: 'concept', title: 'Server test', body: 'Reviewed Graphiti projection.',
      provenance_level: 'authority_backed', evidence_refs: ['graphiti:fact:test'], creator: 'test:server'
    }
  });
  const wikiProposalContent = (wikiProposalResult as { content: Array<{ type: string; text?: string }> }).content[0];
  if (!wikiProposalContent?.text) throw new Error('Expected a Wiki proposal response.');
  const wikiProposal = JSON.parse(wikiProposalContent.text) as { proposal: { id: string } };
  const wikiReviewResult = await client.callTool({
    name: 'review_wiki_page', arguments: { proposal_id: wikiProposal.proposal.id, action: 'reject', confirmed: true }
  });
  const wikiReviewContent = (wikiReviewResult as { content: Array<{ type: string; text?: string }> }).content[0];
  if (!wikiReviewContent?.text) throw new Error('Expected a Wiki review response.');
  assert.equal((JSON.parse(wikiReviewContent.text) as { proposal: { review_state: string } }).proposal.review_state, 'rejected');

  await client.close();
  await server.close();
  await rm(parent, { recursive: true, force: true });
});
