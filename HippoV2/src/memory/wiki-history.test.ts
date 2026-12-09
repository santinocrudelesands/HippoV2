import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AuditLog } from './audit.js';
import { queryWikiChanges, rebuildWikiLog } from './wiki-history.js';
import { resolveMemoryWorkspace } from './workspace.js';

test('wiki change history is bounded, filterable, and rebuilds a derived human log', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-history-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const audit = new AuditLog(workspace, () => '2026-07-20T12:00:00.000Z');
  await audit.append({ event: 'wiki_source_ingested', source_id: 'source_1', source_hash: 'hash', status: 'ingested' });
  await audit.append({ event: 'memory_created', canonical_id: 'memory_1', status: 'stored' });

  const changes = await queryWikiChanges(audit, { source_id: 'source_1', limit: 10 });

  assert.equal(changes.total, 1);
  assert.match(changes.summary, /source_1/);
  await assert.rejects(rebuildWikiLog(audit, workspace, false), /confirmation/i);
  const rebuilt = await rebuildWikiLog(audit, workspace, true);
  assert.equal(await readFile(workspace.wikiLog, 'utf8'), rebuilt.markdown);
  assert.match(rebuilt.markdown, /wiki_source_ingested/);
  await rm(parent, { recursive: true, force: true });
});

test('wiki history bounds audit diagnostics while reporting the full malformed-line count', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-history-malformed-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  await mkdir(workspace.logs, { recursive: true });
  await writeFile(join(workspace.logs, 'audit.jsonl'), [
    ...Array.from({ length: 105 }, () => '{'),
    JSON.stringify({ at: '2026-07-20T12:00:00.000Z', event: 'wiki_index_rebuilt' }),
    ''
  ].join('\n'), 'utf8');
  const audit = new AuditLog(workspace);

  const changes = await queryWikiChanges(audit);
  assert.equal(changes.audit_issue_count, 105);
  assert.equal(changes.audit_issues.length, 100);
  assert.equal(changes.audit_issues_truncated, true);
  const rebuilt = await rebuildWikiLog(audit, workspace, true);
  assert.match(rebuilt.markdown, /105 malformed audit line/);
  await rm(parent, { recursive: true, force: true });
});

test('wiki history reports when older audit input is omitted by the resource bound', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-wiki-history-input-bound-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  await mkdir(workspace.logs, { recursive: true });
  await writeFile(join(workspace.logs, 'audit.jsonl'), [
    'x'.repeat(1_100_000),
    JSON.stringify({ at: '2026-07-20T12:00:00.000Z', event: 'wiki_index_rebuilt' }),
    ''
  ].join('\n'), 'utf8');
  const audit = new AuditLog(workspace);

  const changes = await queryWikiChanges(audit);
  assert.equal(changes.audit_input_truncated, true);
  const rebuilt = await rebuildWikiLog(audit, workspace, true);
  assert.match(rebuilt.markdown, /older audit input.*omitted/i);
  await rm(parent, { recursive: true, force: true });
});
