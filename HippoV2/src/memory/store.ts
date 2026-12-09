import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, open, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { CanonicalMemoryIdSchema, CanonicalMemoryMetadataSchema, type CanonicalMemoryMetadata } from './schema.js';
import { initializeMemoryWorkspace, type MemoryWorkspace } from './workspace.js';

export type CanonicalMemoryRecord = {
  metadata: CanonicalMemoryMetadata;
  body: string;
};

export type StoredCanonicalMemoryRecord = CanonicalMemoryRecord & {
  path: string;
};

export type CanonicalMemoryListFilters = {
  scope?: CanonicalMemoryMetadata['scope'];
  projectId?: string;
  memoryType?: CanonicalMemoryMetadata['memory_type'];
  status?: CanonicalMemoryMetadata['status'];
};

export type MarkdownMemoryStoreOptions = {
  syncDirectory?: (path: string) => Promise<void>;
  removeTemporaryFile?: (path: string) => Promise<void>;
  removePublishedFile?: (path: string) => Promise<void>;
};

function encodeMemoryId(id: string): string {
  return Buffer.from(id, 'utf8').toString('base64url');
}

function serializeRecord(record: CanonicalMemoryRecord): string {
  return `---\n${stringify(record.metadata).trimEnd()}\n---\n\n${record.body}`;
}

function parseRecord(content: string, path: string): StoredCanonicalMemoryRecord {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n\r?\n([\s\S]*)$/.exec(content);
  if (!match || match[1] === undefined || match[2] === undefined) {
    throw new Error(`Invalid canonical memory frontmatter in ${path}.`);
  }

  const metadata = CanonicalMemoryMetadataSchema.parse(parse(match[1]));
  return { metadata, body: match[2], path };
}

async function markdownFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Canonical memory path must not be a symbolic link: ${path}`);
    }
    if (entry.isDirectory()) return markdownFiles(path);
    return entry.isFile() && entry.name.endsWith('.md') ? [path] : [];
  }));
  return files.flat();
}

async function readCanonicalFile(path: string): Promise<string> {
  const metadata = await lstat(path);
  if (metadata.isSymbolicLink()) {
    throw new Error(`Canonical memory path must not be a symbolic link: ${path}`);
  }
  if (!metadata.isFile()) {
    throw new Error(`Canonical memory path must be a file: ${path}`);
  }

  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  let handle;
  try {
    handle = await open(path, flags);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ELOOP') {
      throw new Error(`Canonical memory path must not be a symbolic link: ${path}`);
    }
    throw error;
  }
  try {
    if (!(await handle.stat()).isFile()) {
      throw new Error(`Canonical memory path must be a file: ${path}`);
    }
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}

async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function storageFailure(message: string, causes: unknown[]): Error {
  const error = new Error(message) as Error & { causes: unknown[] };
  error.causes = causes;
  return error;
}

export class MarkdownMemoryStore {
  private readonly syncDirectoryOperation: (path: string) => Promise<void>;
  private readonly removeTemporaryFile: (path: string) => Promise<void>;
  private readonly removePublishedFile: (path: string) => Promise<void>;

  constructor(
    private readonly workspace: MemoryWorkspace,
    options: MarkdownMemoryStoreOptions = {}
  ) {
    this.syncDirectoryOperation = options.syncDirectory ?? syncDirectory;
    this.removeTemporaryFile = options.removeTemporaryFile ?? unlink;
    this.removePublishedFile = options.removePublishedFile ?? unlink;
  }

  private recordPath(id: string): string {
    return join(this.workspace.memories, `${encodeMemoryId(CanonicalMemoryIdSchema.parse(id))}.md`);
  }

  async write(record: CanonicalMemoryRecord): Promise<StoredCanonicalMemoryRecord> {
    const metadata = CanonicalMemoryMetadataSchema.parse(record.metadata);
    const directory = this.workspace.memories;
    const path = this.recordPath(metadata.id);
    const temporaryPath = join(directory, `.record.${randomUUID()}.tmp`);

    await initializeMemoryWorkspace(this.workspace);
    let handle;
    let committed = false;
    let operationFailed = false;
    let operationError: unknown;
    try {
      handle = await open(temporaryPath, 'wx', 0o600);
      await handle.writeFile(serializeRecord({ metadata, body: record.body }), 'utf8');
      await handle.sync();
      await handle.close();
      handle = undefined;
      try {
        await link(temporaryPath, path);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
          throw new Error(`Canonical memory already exists: ${metadata.id}`);
        }
        throw error;
      }

      try {
        await this.syncDirectoryOperation(directory);
        committed = true;
      } catch (syncError) {
        let removed = false;
        try {
          await this.removePublishedFile(path);
          removed = true;
        } catch (rollbackError) {
          if (rollbackError instanceof Error && 'code' in rollbackError && rollbackError.code === 'ENOENT') {
            removed = true;
          } else {
            try {
              await this.syncDirectoryOperation(directory);
              committed = true;
            } catch (recoverySyncError) {
              throw storageFailure(
                'Publication state is indeterminate after rollback failure.',
                [syncError, rollbackError, recoverySyncError]
              );
            }
          }
        }

        if (removed) {
          try {
            await this.syncDirectoryOperation(directory);
          } catch (rollbackSyncError) {
            throw storageFailure(
              'Publication failed and rollback could not be synced.',
              [syncError, rollbackSyncError]
            );
          }
          throw syncError;
        }
      }
    } catch (error) {
      operationFailed = true;
      operationError = error;
      throw error;
    } finally {
      await handle?.close().catch(() => undefined);
      try {
        await this.removeTemporaryFile(temporaryPath);
      } catch (cleanupError) {
        const missing = cleanupError instanceof Error && 'code' in cleanupError && cleanupError.code === 'ENOENT';
        if (!committed && !missing) {
          if (operationFailed) {
            if (operationError instanceof Error) {
              (operationError as Error & { cleanupError?: unknown }).cleanupError = cleanupError;
            }
          } else {
            throw cleanupError;
          }
        }
      }
    }
    return { metadata, body: record.body, path };
  }

  async readById(id: string): Promise<StoredCanonicalMemoryRecord> {
    await initializeMemoryWorkspace(this.workspace);
    const record = await this.findById(id);
    if (record) return record;
    throw new Error(`Canonical memory not found: ${id}`);
  }

  async update(record: CanonicalMemoryRecord): Promise<StoredCanonicalMemoryRecord> {
    const metadata = CanonicalMemoryMetadataSchema.parse(record.metadata);
    await initializeMemoryWorkspace(this.workspace);
    const path = this.recordPath(metadata.id);
    await this.readById(metadata.id);
    const temporaryPath = join(this.workspace.memories, `.update.${randomUUID()}.tmp`);
    const handle = await open(temporaryPath, 'wx', 0o600);
    try {
      await handle.writeFile(serializeRecord({ metadata, body: record.body }), 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(temporaryPath, path);
      await this.syncDirectoryOperation(this.workspace.memories);
    } catch (error) {
      await this.removeTemporaryFile(temporaryPath).catch(() => undefined);
      throw error;
    }
    return { metadata, body: record.body, path };
  }

  async deleteById(id: string): Promise<StoredCanonicalMemoryRecord> {
    await initializeMemoryWorkspace(this.workspace);
    const existing = await this.readById(id);
    await unlink(existing.path);
    await this.syncDirectoryOperation(this.workspace.memories);
    return existing;
  }

  private async findById(id: string): Promise<StoredCanonicalMemoryRecord | undefined> {
    const path = this.recordPath(id);
    try {
      const record = parseRecord(await readCanonicalFile(path), path);
      if (record.metadata.id !== id) {
        throw new Error(`Canonical memory ID mismatch in ${path}.`);
      }
      return record;
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
      throw error;
    }
  }

  async list(filters: CanonicalMemoryListFilters = {}): Promise<StoredCanonicalMemoryRecord[]> {
    await initializeMemoryWorkspace(this.workspace);
    const files = (await markdownFiles(this.workspace.memories)).sort();
    const records = await Promise.all(files.map(async (path) => {
      const record = parseRecord(await readCanonicalFile(path), path);
      if (this.recordPath(record.metadata.id) !== path) {
        throw new Error(`Noncanonical memory path for ${record.metadata.id}: ${path}`);
      }
      return record;
    }));
    return records.filter((record) =>
      (filters.scope === undefined || record.metadata.scope === filters.scope)
      && (filters.projectId === undefined || record.metadata.project_id === filters.projectId)
      && (filters.memoryType === undefined || record.metadata.memory_type === filters.memoryType)
      && (filters.status === undefined || record.metadata.status === filters.status)
    );
  }
}
