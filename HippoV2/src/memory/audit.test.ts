import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AuditLog, boundedAuditReadRange } from './audit.js';
import { resolveMemoryWorkspace } from './workspace.js';

test('audit log records structured events without raw memory content', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-audit-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const audit = new AuditLog(workspace, () => '2026-07-16T12:00:00.000Z');

  await audit.append({ event: 'memory_created', canonical_id: 'm1', status: 'stored' });
  const entries = await audit.list();

  assert.deepEqual(entries, [{ at: '2026-07-16T12:00:00.000Z', event: 'memory_created', canonical_id: 'm1', status: 'stored' }]);
  await rm(parent, { recursive: true, force: true });
});

test('audit log refuses to follow a symbolic-link log file', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-audit-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  await mkdir(workspace.logs, { recursive: true });
  const outside = join(parent, 'outside.txt');
  await writeFile(outside, 'unchanged', 'utf8');
  await symlink(outside, join(workspace.logs, 'audit.jsonl'));
  const audit = new AuditLog(workspace);

  await assert.rejects(audit.append({ event: 'memory_created', canonical_id: 'm1' }), /symbolic link|ELOOP/i);
  assert.equal(await readFile(outside, 'utf8'), 'unchanged');
  await rm(parent, { recursive: true, force: true });
});

test('audit inspection preserves valid events around malformed lines', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-audit-malformed-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  await mkdir(workspace.logs, { recursive: true });
  await writeFile(join(workspace.logs, 'audit.jsonl'), [
    JSON.stringify({ at: '2026-07-20T00:00:00.000Z', event: 'wiki_source_ingested', source_id: 'source_1' }),
    '{"at":',
    JSON.stringify({ at: 'invalid', event: 'unknown_event' }),
    JSON.stringify({ at: '2026-07-20T01:00:00.000Z', event: 'wiki_index_rebuilt' }),
    ''
  ].join('\n'), 'utf8');
  const audit = new AuditLog(workspace);

  const inspected = await audit.inspect();

  assert.deepEqual(inspected.events.map((event) => event.event), ['wiki_source_ingested', 'wiki_index_rebuilt']);
  assert.equal(inspected.issues.length, 2);
  assert.equal((await audit.list()).length, 2);
  await rm(parent, { recursive: true, force: true });
});

test('audit inspection strictly validates fields and bounds malformed-line diagnostics', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-audit-bounded-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  await mkdir(workspace.logs, { recursive: true });
  const malformed = Array.from({ length: 105 }, () => '{');
  await writeFile(join(workspace.logs, 'audit.jsonl'), [
    ...malformed,
    JSON.stringify({ at: '2026-07-20T01:00:00.000+01:00', event: 'wiki_index_rebuilt' }),
    JSON.stringify({ at: '2026-07-20T01:00:00.000Z', event: 'wiki_index_rebuilt', unexpected: 'field' }),
    JSON.stringify({ at: '2026-07-20T02:00:00.000Z', event: 'wiki_index_rebuilt', status: 'x'.repeat(241) }),
    JSON.stringify({ at: '2026-07-20T03:00:00.000Z', event: 'wiki_index_rebuilt' }),
    ''
  ].join('\n'), 'utf8');

  const inspected = await new AuditLog(workspace).inspect();

  assert.equal(inspected.events.length, 1);
  assert.equal(inspected.issue_count, 108);
  assert.equal(inspected.issues.length, 100);
  assert.equal(inspected.issues_truncated, true);
  await rm(parent, { recursive: true, force: true });
});

test('audit append rejects records that its reader would classify as malformed', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-audit-append-validation-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  const audit = new AuditLog(workspace, () => '2026-07-20T12:00:00.000Z');

  await assert.rejects(
    audit.append({ event: 'wiki_proposal_rejected', reason: '😀'.repeat(100) }),
    /too long/i
  );
  assert.deepEqual(await audit.list(), []);
  await rm(parent, { recursive: true, force: true });
});

test('audit inspection bounds input bytes and retains complete recent records', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-audit-input-bound-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });
  await mkdir(workspace.logs, { recursive: true });
  await writeFile(join(workspace.logs, 'audit.jsonl'), [
    'x'.repeat(1_100_000),
    JSON.stringify({ at: '2026-07-20T03:00:00.000Z', event: 'wiki_index_rebuilt' }),
    ''
  ].join('\n'), 'utf8');

  const inspected = await new AuditLog(workspace).inspect();

  assert.equal(inspected.input_truncated, true);
  assert.deepEqual(inspected.events.map((event) => event.event), ['wiki_index_rebuilt']);
  await rm(parent, { recursive: true, force: true });
});

test('bounded audit reads snapshot both ends of the inspected file window', () => {
  assert.deepEqual(boundedAuditReadRange(1_100_000), { start: 100_000, end: 1_099_999 });
  assert.equal(boundedAuditReadRange(0), undefined);
});
