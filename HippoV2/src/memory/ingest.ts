import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';
import type { AuditLog } from './audit.js';
import type { KnowledgeWikiStore, StoredKnowledgePage } from './wiki.js';
import { inspectWikiSource } from './wiki-source.js';

export type IngestResult = {
  status: 'ingested' | 'unchanged' | 'updated';
  page: StoredKnowledgePage;
  audit_warning?: string;
};

export async function ingestSource(
  sourcePath: string,
  wiki: KnowledgeWikiStore,
  options: { now?: () => string; maxBytes?: number; audit?: AuditLog } = {}
): Promise<IngestResult> {
  const inspected = await inspectWikiSource(sourcePath, { includeContent: true, maxBytes: options.maxBytes });
  const { path, source_hash: sourceHash, source_updated_at: sourceUpdatedAt } = inspected;
  const body = inspected.content ?? '';
  const id = `source_${createHash('sha256').update(path).digest('hex').slice(0, 24)}`;
  const verifiedAt = (options.now ?? (() => new Date().toISOString()))();
  const existing = await wiki.read(id);
  if (existing?.source_hash === sourceHash) {
    const { path: _storedPath, ...pageInput } = existing;
    const page = await wiki.write({
      ...pageInput,
      source_updated_at: sourceUpdatedAt,
      source_updated_at_provenance: 'filesystem_mtime',
      last_verified_at: verifiedAt
    });
    try {
      await options.audit?.append({ event: 'wiki_source_verified', source_id: page.id, source_hash: page.source_hash, status: 'unchanged' });
      return { status: 'unchanged', page };
    } catch (error) {
      return { status: 'unchanged', page, audit_warning: error instanceof Error ? error.message.slice(0, 240) : 'Audit append failed.' };
    }
  }
  const page = await wiki.write({
    id,
    kind: 'source',
    title: basename(path, extname(path)),
    body,
    source_path: path,
    source_hash: sourceHash,
    ingested_at: verifiedAt,
    source_updated_at: sourceUpdatedAt,
    source_updated_at_provenance: 'filesystem_mtime',
    last_verified_at: verifiedAt,
    status: 'current'
  });
  const status = existing ? 'updated' as const : 'ingested' as const;
  try {
    await options.audit?.append({
      event: existing ? 'wiki_source_updated' : 'wiki_source_ingested', source_id: page.id,
      source_hash: page.source_hash, status
    });
    return { status, page };
  } catch (error) {
    return { status, page, audit_warning: error instanceof Error ? error.message.slice(0, 240) : 'Audit append failed.' };
  }
}
