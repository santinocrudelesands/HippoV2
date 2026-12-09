import type { CanonicalMemoryMetadata } from './schema.js';
import type { MarkdownMemoryStore } from './store.js';

export type MarkdownSearchOptions = {
  scope?: CanonicalMemoryMetadata['scope'];
  projectId?: string;
  limit?: number;
  maxFileBytes?: number;
  includeStatuses?: CanonicalMemoryMetadata['status'][];
  debug?: {
    onTiming: (timing: { stage: 'lexical_search'; duration_ms: number; candidate_count: number }) => void;
  };
};

export type MarkdownSearchResult = {
  backend: 'markdown';
  match: 'lexical';
  id: string;
  content: string;
  title: string;
  path: string;
  snippet: string;
  score: number;
  confidence: CanonicalMemoryMetadata['confidence'];
  memory_type: CanonicalMemoryMetadata['memory_type'];
  scope: CanonicalMemoryMetadata['scope'];
  project_id?: string;
  backend_refs: CanonicalMemoryMetadata['backend_refs'];
  authority: CanonicalMemoryMetadata['authority'];
  operation_state: CanonicalMemoryMetadata['operation_state'];
};

function terms(value: string): string[] {
  return value.toLocaleLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [];
}

function snippet(body: string, query: string, length = 240): string {
  const lower = body.toLocaleLowerCase();
  const index = lower.indexOf(query.toLocaleLowerCase());
  const start = Math.max(0, index < 0 ? 0 : index - 60);
  const value = body.slice(start, start + length).replace(/\s+/g, ' ').trim();
  return start > 0 ? `…${value}` : value;
}

export async function searchMarkdownMemories(
  store: MarkdownMemoryStore,
  query: string,
  options: MarkdownSearchOptions = {}
): Promise<MarkdownSearchResult[]> {
  const startedAt = performance.now();
  const queryTerms = [...new Set(terms(query))];
  if (queryTerms.length === 0) return [];
  const statuses = options.includeStatuses ?? ['active'];
  const records = await store.list({ scope: options.scope, projectId: options.projectId });
  const maxBytes = options.maxFileBytes ?? 1_000_000;

  const results = records.flatMap((record): MarkdownSearchResult[] => {
    if (!statuses.includes(record.metadata.status)) return [];
    if (record.metadata.review_state !== 'approved') return [];
    if (Buffer.byteLength(record.body, 'utf8') > maxBytes) return [];
    const searchable = [
      record.metadata.title,
      record.body,
      record.metadata.memory_type,
      record.metadata.scope,
      record.metadata.project_id ?? ''
    ].join('\n').toLocaleLowerCase();
    const matched = queryTerms.filter((term) => searchable.includes(term));
    if (matched.length === 0) return [];
    const coverage = matched.length / queryTerms.length;
    const exactPhrase = searchable.includes(query.toLocaleLowerCase()) ? 1 : 0;
    const titleMatches = queryTerms.filter((term) => record.metadata.title.toLocaleLowerCase().includes(term)).length;
    const score = Number((coverage * 10 + exactPhrase * 5 + titleMatches * 2).toFixed(4));
    return [{
      backend: 'markdown',
      match: 'lexical',
      id: record.metadata.id,
      content: record.body,
      title: record.metadata.title,
      path: record.path,
      snippet: snippet(record.body, query),
      score,
      confidence: record.metadata.confidence,
      memory_type: record.metadata.memory_type,
      scope: record.metadata.scope,
      ...(record.metadata.project_id === undefined ? {} : { project_id: record.metadata.project_id }),
      backend_refs: record.metadata.backend_refs,
      authority: record.metadata.authority,
      operation_state: record.metadata.operation_state
    }];
  }).sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
    .slice(0, Math.max(0, options.limit ?? 10));
  if (options.debug) {
    try {
      options.debug.onTiming({
        stage: 'lexical_search',
        duration_ms: Number((performance.now() - startedAt).toFixed(3)),
        candidate_count: results.length
      });
    } catch {
      // Observability must never make recall fail.
    }
  }
  return results;
}
