import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CanonicalMemoryMetadata } from './schema.js';
import { MarkdownMemoryStore } from './store.js';
import { initializeMemoryWorkspace, resolveMemoryWorkspace } from './workspace.js';

export type StorageVerificationResult = {
  status: 'passed';
  target: string;
  workspace: string;
  checks: string[];
  warnings: string[];
};

type CliOptions = {
  target?: string;
  keep?: boolean;
};

const checks: string[] = [];
const warnings: string[] = [];

function pass(check: string): void {
  checks.push(check);
}

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0));
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function metadata(id: string): CanonicalMemoryMetadata {
  return {
    id,
    title: 'Storage Verification',
    scope: 'global',
    visibility: 'private',
    memory_type: 'temporary',
    status: 'active',
    review_state: 'approved',
    confidence: 'strong',
    created_at: '2026-07-17T00:00:00.000Z',
    updated_at: '2026-07-17T00:00:00.000Z',
    source_refs: ['storage-verification'],
    backend_refs: { mem0: [], graphiti: { episode_ids: [], fact_ids: [] } },
    authority: 'ledger',
    operation_state: 'completed',
    hippo_managed: true,
    supersedes: [],
    superseded_by: []
  };
}

async function expectRejects(operation: () => Promise<unknown>, pattern: RegExp, check: string): Promise<void> {
  try {
    await operation();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    assertCondition(pattern.test(message), `${check} failed with unexpected error: ${message}`);
    pass(check);
    return;
  }
  throw new Error(`${check} unexpectedly succeeded.`);
}

async function verifyLockDirectory(root: string): Promise<void> {
  const lock = join(root, '.writer-lock-test');
  await rm(lock, { recursive: true, force: true });
  await mkdir(lock, { mode: 0o700 });
  await expectRejects(async () => mkdir(lock, { mode: 0o700 }), /EEXIST|file already exists/i, 'single-writer lock directory rejects a second creator');
  await rm(lock, { recursive: true, force: true });
}

async function verifyAtomicFilesystem(root: string): Promise<void> {
  const directory = join(root, 'atomic');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temp = join(directory, 'record.tmp');
  const published = join(directory, 'record.md');
  await writeFile(temp, 'one', { flag: 'wx', mode: 0o600 });
  await rename(temp, published);
  await syncDirectory(directory);
  assertCondition(await readFile(published, 'utf8') === 'one', 'atomic rename did not publish readable content.');
  pass('atomic write/rename/directory sync publishes readable content');

  await expectRejects(async () => writeFile(published, 'two', { flag: 'wx', mode: 0o600 }), /EEXIST|file already exists/i, 'exclusive create refuses to overwrite an existing file');
}

async function verifySymlinkRejection(root: string): Promise<void> {
  const real = join(root, 'real');
  const linked = join(root, 'linked');
  await mkdir(real, { mode: 0o700 });
  await symlink(real, linked, 'dir');
  const workspace = resolveMemoryWorkspace({ env: { HIPPO_MEMORY_HOME: linked } });
  await expectRejects(async () => initializeMemoryWorkspace(workspace), /symbolic link/i, 'workspace initialization rejects symlinked paths');
}

async function verifyStore(root: string): Promise<void> {
  const workspace = resolveMemoryWorkspace({ env: { HIPPO_MEMORY_HOME: join(root, 'workspace') } });
  await initializeMemoryWorkspace(workspace);
  const homeMode = (await lstat(workspace.home)).mode & 0o777;
  assertCondition(homeMode === 0o700, `workspace mode is ${homeMode.toString(8)}, expected 700.`);
  pass('workspace directories initialize with private permissions');

  const store = new MarkdownMemoryStore(workspace);
  const first = await store.write({ metadata: metadata('storage_verify_1'), body: 'first body' });
  const recordMode = (await lstat(first.path)).mode & 0o777;
  assertCondition(recordMode === 0o600, `ledger file mode is ${recordMode.toString(8)}, expected 600.`);
  assertCondition((await store.readById('storage_verify_1')).body === 'first body', 'read-after-write returned unexpected body.');
  pass('ledger write is private and read-after-write succeeds');

  await expectRejects(async () => store.write({ metadata: metadata('storage_verify_1'), body: 'duplicate' }), /already exists/i, 'ledger write refuses duplicate IDs');

  await store.update({ metadata: { ...metadata('storage_verify_1'), updated_at: '2026-07-17T00:00:01.000Z' }, body: 'updated body' });
  assertCondition((await store.readById('storage_verify_1')).body === 'updated body', 'atomic update did not persist new body.');
  pass('ledger update/rename persists new body');

  await store.deleteById('storage_verify_1');
  await expectRejects(async () => store.readById('storage_verify_1'), /not found/i, 'ledger delete removes the record and syncs directory state');
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {};
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === '--target') {
      const value = argv[index + 1];
      if (!value) throw new Error('--target requires a path.');
      options.target = value;
      index += 1;
    } else if (item === '--keep') {
      options.keep = true;
    } else if (item === '--help' || item === '-h') {
      console.log('Usage: npm run verify:storage -- --target /persistent/path [--keep]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${item}`);
    }
  }
  return options;
}

export async function verifyPersistentStorage(target: string, options: { keep?: boolean } = {}): Promise<StorageVerificationResult> {
  const resolvedTarget = resolve(target);
  await mkdir(resolvedTarget, { recursive: true, mode: 0o700 });
  const runRoot = join(resolvedTarget, `.storage-validation-${process.pid}-${Date.now()}`);
  await mkdir(runRoot, { mode: 0o700 });
  try {
    await verifyLockDirectory(runRoot);
    await verifyAtomicFilesystem(runRoot);
    await verifySymlinkRejection(runRoot);
    await verifyStore(runRoot);
    warnings.push('Persistence across process/container/NFS restarts must be validated by rerunning this command after restarting the storage/runtime.');
    warnings.push('Runtime writer-lock enforcement is available; deployment orchestration must still run only one writer per HIPPO_MEMORY_HOME.');
    return { status: 'passed', target: resolvedTarget, workspace: runRoot, checks: [...checks], warnings: [...warnings] };
  } finally {
    if (!options.keep) await rm(runRoot, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const target = options.target ?? process.env.HIPPO_MEMORY_HOME;
  if (!target) throw new Error('Provide --target or HIPPO_MEMORY_HOME for storage verification.');
  const result = await verifyPersistentStorage(target, { keep: options.keep });
  console.log(JSON.stringify(result, null, 2));
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
