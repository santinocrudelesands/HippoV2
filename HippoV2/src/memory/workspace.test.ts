import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, stat, symlink } from 'node:fs/promises';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { acquireMemoryWorkspaceWriterLock, initializeMemoryWorkspace, resolveMemoryWorkspace } from './workspace.js';

const execFileAsync = promisify(execFile);

test('memory workspace respects HIPPO_MEMORY_HOME', () => {
  const workspace = resolveMemoryWorkspace({
    cwd: '/repo/hippo',
    env: { HIPPO_MEMORY_HOME: '/var/lib/hippo-memory' }
  });

  assert.equal(workspace.home, '/var/lib/hippo-memory');
  assert.equal(workspace.raw, '/var/lib/hippo-memory/raw');
  assert.equal(workspace.wiki, '/var/lib/hippo-memory/wiki');
  assert.equal(workspace.memories, '/var/lib/hippo-memory/wiki/memories');
  assert.equal(workspace.inbox, '/var/lib/hippo-memory/wiki/inbox');
  assert.equal(workspace.proposals, '/var/lib/hippo-memory/wiki/inbox/proposals');
  assert.equal(workspace.indexes, '/var/lib/hippo-memory/indexes');
  assert.equal(workspace.backends, '/var/lib/hippo-memory/backends');
  assert.equal(workspace.logs, '/var/lib/hippo-memory/wiki/logs');
});

test('memory workspace defaults to a repo-local path', () => {
  const workspace = resolveMemoryWorkspace({ cwd: '/repo/hippo', env: {} });

  assert.equal(workspace.home, '/repo/hippo/.hippo-memory');
});

test('memory workspace directories are created only by explicit initialization', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-workspace-'));
  const home = join(parent, 'memory');
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: home } });

  await assert.rejects(access(workspace.home));
  await mkdir(workspace.proposals, { recursive: true, mode: 0o755 });
  await mkdir(workspace.raw, { recursive: true, mode: 0o755 });
  await initializeMemoryWorkspace(workspace);

  for (const directory of [workspace.home, workspace.wiki, workspace.inbox, workspace.raw, workspace.memories, workspace.proposals, workspace.indexes, workspace.backends, workspace.logs]) {
    await access(directory);
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
  }

  await rm(parent, { recursive: true, force: true });
});

test('memory workspace initialization rejects a symlinked workspace root', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-workspace-'));
  const outside = join(parent, 'outside');
  const home = join(parent, 'memory');
  await mkdir(outside, { mode: 0o755 });
  await symlink(outside, home, 'dir');
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: home } });

  await assert.rejects(initializeMemoryWorkspace(workspace), /symbolic link/);
  assert.equal((await stat(outside)).mode & 0o777, 0o755);
  await rm(parent, { recursive: true, force: true });
});

test('memory workspace initialization rejects a symlinked ancestor component', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-workspace-'));
  const outside = join(parent, 'outside');
  const alias = join(parent, 'alias');
  await mkdir(outside, { mode: 0o755 });
  await symlink(outside, alias, 'dir');
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(alias, 'memory') } });

  await assert.rejects(initializeMemoryWorkspace(workspace), /symbolic link/);
  await assert.rejects(access(join(outside, 'memory')));
  await rm(parent, { recursive: true, force: true });
});

test('memory workspace writer lock records an owner and rejects a second process', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-workspace-'));
  const workspace = resolveMemoryWorkspace({ cwd: parent, env: { HIPPO_MEMORY_HOME: join(parent, 'memory') } });

  acquireMemoryWorkspaceWriterLock(workspace);
  const owner = JSON.parse(await readFile(join(workspace.writerLock, 'owner.json'), 'utf8')) as { pid: number };
  assert.equal(owner.pid, process.pid);

  const script = "import { acquireMemoryWorkspaceWriterLock, resolveMemoryWorkspace } from './src/memory/workspace.ts'; acquireMemoryWorkspaceWriterLock(resolveMemoryWorkspace({ env: { HIPPO_MEMORY_HOME: process.argv[1] } }));";
  await assert.rejects(
    execFileAsync(process.execPath, ['--import', 'tsx', '--eval', script, workspace.home]),
    /already locked by another writer/
  );

  await rm(parent, { recursive: true, force: true });
});
