import { constants, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { lstat, mkdir, open } from 'node:fs/promises';
import { isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path';

export type MemoryWorkspace = {
  home: string;
  writerLock: string;
  raw: string;
  rawInbox: string;
  rawProjects: string;
  rawTranscripts: string;
  rawDocs: string;
  wiki: string;
  sources: string;
  concepts: string;
  entities: string;
  projects: string;
  procedures: string;
  decisions: string;
  troubleshooting: string;
  wikiIndex: string;
  wikiLog: string;
  memories: string;
  inbox: string;
  proposals: string;
  wikiPageProposals: string;
  indexes: string;
  backends: string;
  logs: string;
};

type ResolveMemoryWorkspaceOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
};

export function resolveMemoryWorkspace(options: ResolveMemoryWorkspaceOptions = {}): MemoryWorkspace {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const home = resolve(cwd, env.HIPPO_MEMORY_HOME ?? '.hippo-memory');
  const wiki = resolve(home, 'wiki');
  const inbox = resolve(wiki, 'inbox');
  const raw = resolve(home, 'raw');

  return {
    home,
    writerLock: resolve(home, '.writer-lock'),
    raw,
    rawInbox: resolve(raw, 'inbox'),
    rawProjects: resolve(raw, 'projects'),
    rawTranscripts: resolve(raw, 'transcripts'),
    rawDocs: resolve(raw, 'docs'),
    wiki,
    sources: resolve(wiki, 'sources'),
    concepts: resolve(wiki, 'concepts'),
    entities: resolve(wiki, 'entities'),
    projects: resolve(wiki, 'projects'),
    procedures: resolve(wiki, 'procedures'),
    decisions: resolve(wiki, 'decisions'),
    troubleshooting: resolve(wiki, 'troubleshooting'),
    wikiIndex: resolve(wiki, 'index.md'),
    wikiLog: resolve(wiki, 'log.md'),
    memories: resolve(wiki, 'memories'),
    inbox,
    proposals: resolve(inbox, 'proposals'),
    wikiPageProposals: resolve(inbox, 'wiki-pages'),
    indexes: resolve(home, 'indexes'),
    backends: resolve(home, 'backends'),
    logs: resolve(wiki, 'logs')
  };
}

const heldWorkspaceLocks = new Set<string>();

function releaseWorkspaceLock(lockPath: string): void {
  if (!heldWorkspaceLocks.delete(lockPath)) return;
  rmSync(lockPath, { recursive: true, force: true });
}

function installLockCleanup(lockPath: string): void {
  process.once('exit', () => releaseWorkspaceLock(lockPath));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      releaseWorkspaceLock(lockPath);
      process.kill(process.pid, signal);
    });
  }
}

export function acquireMemoryWorkspaceWriterLock(workspace: MemoryWorkspace): void {
  if (heldWorkspaceLocks.has(workspace.writerLock)) return;
  mkdirSync(workspace.home, { recursive: true, mode: 0o700 });
  try {
    mkdirSync(workspace.writerLock, { mode: 0o700 });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw new Error(`Memory workspace is already locked by another writer: ${workspace.writerLock}`);
    }
    throw error;
  }
  writeFileSync(join(workspace.writerLock, 'owner.json'), `${JSON.stringify({ pid: process.pid, acquired_at: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  heldWorkspaceLocks.add(workspace.writerLock);
  installLockCleanup(workspace.writerLock);
}

function assertWorkspacePath(home: string, directory: string): void {
  const pathFromHome = relative(home, directory);
  if (pathFromHome === '..' || pathFromHome.startsWith(`..${sep}`) || isAbsolute(pathFromHome)) {
    throw new Error(`Memory workspace path escapes its root: ${directory}`);
  }
}

async function assertNoSymbolicLinkComponents(path: string): Promise<void> {
  const root = parsePath(path).root;
  let current = root;
  for (const component of path.slice(root.length).split(sep).filter(Boolean)) {
    current = join(current, component);
    try {
      const metadata = await lstat(current);
      if (metadata.isSymbolicLink()) {
        throw new Error(`Memory workspace path component must not be a symbolic link: ${current}`);
      }
      if (!metadata.isDirectory()) {
        throw new Error(`Memory workspace path component must be a directory: ${current}`);
      }
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
      throw error;
    }
  }
}

async function secureDirectory(directory: string): Promise<void> {
  try {
    await mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  }

  const metadata = await lstat(directory);
  if (metadata.isSymbolicLink()) {
    throw new Error(`Memory workspace path must not be a symbolic link: ${directory}`);
  }
  if (!metadata.isDirectory()) {
    throw new Error(`Memory workspace path must be a directory: ${directory}`);
  }

  const flags = constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0);
  const handle = await open(directory, flags);
  try {
    if (!(await handle.stat()).isDirectory()) {
      throw new Error(`Memory workspace path must be a directory: ${directory}`);
    }
    await handle.chmod(0o700);
  } finally {
    await handle.close();
  }
}

export async function initializeMemoryWorkspace(workspace: MemoryWorkspace): Promise<void> {
  const directories = [
    workspace.home,
    workspace.wiki,
    workspace.inbox,
    workspace.raw,
    workspace.rawInbox,
    workspace.rawProjects,
    workspace.rawTranscripts,
    workspace.rawDocs,
    workspace.sources,
    workspace.concepts,
    workspace.entities,
    workspace.projects,
    workspace.procedures,
    workspace.decisions,
    workspace.troubleshooting,
    workspace.memories,
    workspace.proposals,
    workspace.wikiPageProposals,
    workspace.indexes,
    workspace.backends,
    workspace.logs
  ];

  for (const directory of directories) {
    assertWorkspacePath(workspace.home, directory);
    await assertNoSymbolicLinkComponents(directory);
    await secureDirectory(directory);
  }
}
