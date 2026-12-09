import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { initializeMemoryWorkspace, type MemoryWorkspace } from './workspace.js';

export type AuditEvent = {
  event: 'memory_created' | 'proposal_created' | 'proposal_approved' | 'proposal_rejected' | 'backend_write_succeeded' | 'backend_write_failed' | 'memory_archived' | 'memory_archive_failed' | 'memory_deleted' | 'memory_delete_failed' | 'memory_superseded' | 'memory_merged' | 'reconciliation_review_rejected' | 'reconciliation_applied' | 'reconciliation_failed'
    | 'wiki_source_ingested' | 'wiki_source_updated' | 'wiki_source_verified' | 'wiki_proposal_created'
    | 'wiki_proposal_approved' | 'wiki_proposal_rejected' | 'wiki_proposal_disputed' | 'wiki_page_published' | 'wiki_index_rebuilt';
  canonical_id?: string;
  proposal_id?: string;
  backend?: 'mem0' | 'graphiti';
  status?: string;
  page_id?: string;
  source_id?: string;
  source_hash?: string;
  reason?: string;
};

export type StoredAuditEvent = AuditEvent & { at: string };
export type AuditReadIssue = { line: number; message: string };
export type AuditInspection = {
  events: StoredAuditEvent[];
  issues: AuditReadIssue[];
  issue_count: number;
  issues_truncated: boolean;
  input_truncated: boolean;
};

const MAX_AUDIT_READ_BYTES = 1_000_000;

export function boundedAuditReadRange(size: number): { start: number; end: number } | undefined {
  if (size <= 0) return undefined;
  return { start: Math.max(0, size - MAX_AUDIT_READ_BYTES), end: size - 1 };
}

const eventNames = new Set<AuditEvent['event']>([
  'memory_created', 'proposal_created', 'proposal_approved', 'proposal_rejected', 'backend_write_succeeded',
  'backend_write_failed', 'memory_archived', 'memory_archive_failed', 'memory_deleted', 'memory_delete_failed',
  'memory_superseded', 'memory_merged', 'reconciliation_review_rejected', 'reconciliation_applied',
  'reconciliation_failed', 'wiki_source_ingested', 'wiki_source_updated', 'wiki_source_verified',
  'wiki_proposal_created', 'wiki_proposal_approved', 'wiki_proposal_rejected', 'wiki_proposal_disputed',
  'wiki_page_published', 'wiki_index_rebuilt'
]);

function parseStoredEvent(line: string): StoredAuditEvent {
  if (Buffer.byteLength(line, 'utf8') > 4_096) throw new Error('Audit record exceeds the size limit.');
  const value: unknown = JSON.parse(line);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Audit record must be an object.');
  const record = value as Record<string, unknown>;
  const allowed = new Set(['at', 'event', 'canonical_id', 'proposal_id', 'backend', 'status', 'page_id', 'source_id', 'source_hash', 'reason']);
  if (Object.keys(record).some((key) => !allowed.has(key))) throw new Error('Audit record contains undeclared fields.');
  if (typeof record.event !== 'string' || !eventNames.has(record.event as AuditEvent['event'])) throw new Error('Unknown audit event.');
  if (typeof record.at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(record.at)
    || Number.isNaN(Date.parse(record.at)) || new Date(record.at).toISOString() !== record.at) {
    throw new Error('Invalid audit timestamp.');
  }
  for (const key of ['canonical_id', 'proposal_id', 'status', 'page_id', 'source_id', 'source_hash', 'reason'] as const) {
    if (record[key] !== undefined && typeof record[key] !== 'string') throw new Error(`Invalid audit field: ${key}.`);
    if (typeof record[key] === 'string' && Buffer.byteLength(record[key], 'utf8') > 240) throw new Error(`Audit field is too long: ${key}.`);
  }
  if (record.backend !== undefined && record.backend !== 'mem0' && record.backend !== 'graphiti') throw new Error('Invalid audit backend.');
  return {
    at: record.at,
    event: record.event as AuditEvent['event'],
    ...(typeof record.canonical_id === 'string' ? { canonical_id: record.canonical_id } : {}),
    ...(typeof record.proposal_id === 'string' ? { proposal_id: record.proposal_id } : {}),
    ...(record.backend === 'mem0' || record.backend === 'graphiti' ? { backend: record.backend } : {}),
    ...(typeof record.status === 'string' ? { status: record.status } : {}),
    ...(typeof record.page_id === 'string' ? { page_id: record.page_id } : {}),
    ...(typeof record.source_id === 'string' ? { source_id: record.source_id } : {}),
    ...(typeof record.source_hash === 'string' ? { source_hash: record.source_hash } : {}),
    ...(typeof record.reason === 'string' ? { reason: record.reason } : {})
  };
}

export class AuditLog {
  private readonly path: string;
  constructor(private readonly workspace: MemoryWorkspace, private readonly now: () => string = () => new Date().toISOString()) {
    this.path = join(workspace.logs, 'audit.jsonl');
  }

  async append(event: AuditEvent): Promise<void> {
    const stored = parseStoredEvent(JSON.stringify({ ...event, at: this.now() }));
    await initializeMemoryWorkspace(this.workspace);
    const flags = constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0);
    const handle = await open(this.path, flags, 0o600);
    try {
      if (!(await handle.stat()).isFile()) throw new Error(`Audit log must be a regular file: ${this.path}`);
      await handle.chmod(0o600);
      await handle.appendFile(`${JSON.stringify(stored)}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    const directory = await open(this.workspace.logs, 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  }

  async inspect(): Promise<AuditInspection> {
    await initializeMemoryWorkspace(this.workspace);
    let handle;
    try { handle = await open(this.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return { events: [], issues: [], issue_count: 0, issues_truncated: false, input_truncated: false };
      }
      throw error;
    }
    const events: StoredAuditEvent[] = [];
    const issues: AuditReadIssue[] = [];
    let issueCount = 0;
    const metadata = await handle.stat();
    if (!metadata.isFile()) {
      await handle.close();
      throw new Error(`Audit log must be a regular file: ${this.path}`);
    }
    const range = boundedAuditReadRange(metadata.size);
    if (!range) {
      await handle.close();
      return { events, issues, issue_count: 0, issues_truncated: false, input_truncated: false };
    }
    const inputTruncated = range.start > 0;
    const stream = handle.createReadStream({ ...range, encoding: 'utf8', autoClose: false });
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    let lineNumber = 0;
    let skipPartialLine = inputTruncated;
    try {
      for await (const line of lines) {
        lineNumber += 1;
        if (skipPartialLine) { skipPartialLine = false; continue; }
        if (!line) continue;
        try { events.push(parseStoredEvent(line)); }
        catch (error) {
          issueCount += 1;
          if (issues.length < 100) issues.push({
            line: lineNumber,
            message: error instanceof Error ? error.message.slice(0, 240) : 'Malformed audit record.'
          });
        }
      }
    } finally {
      lines.close();
      stream.destroy();
      await handle.close();
    }
    return {
      events, issues, issue_count: issueCount,
      issues_truncated: issueCount > issues.length,
      input_truncated: inputTruncated
    };
  }

  async list(): Promise<StoredAuditEvent[]> {
    return (await this.inspect()).events;
  }
}
