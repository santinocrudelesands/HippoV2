import type { KnowledgeWikiStore, StoredKnowledgePage } from './wiki.js';
import { inspectWikiSource, isSupportedWikiSourcePath } from './wiki-source.js';

export type WikiSourceStatus = 'current' | 'changed_on_disk' | 'missing_source' | 'unreadable_source' | 'unsupported';
export type WikiSourceStatusResult = {
  id: string;
  source_path: string;
  status: WikiSourceStatus;
  stored_hash: string;
  current_hash?: string;
  source_updated_at?: string;
  next_action?: string;
};

export type WikiLintFinding = {
  code: string;
  severity: 'error' | 'warning' | 'info';
  path: string;
  page_id?: string;
  message: string;
  next_action: string;
};

async function inspectSourcePage(page: StoredKnowledgePage): Promise<WikiSourceStatusResult> {
  const sourcePath = page.source_path ?? '';
  const sourceHash = page.source_hash ?? '';
  if (!isSupportedWikiSourcePath(sourcePath)) {
    return {
      id: page.id, source_path: sourcePath, status: 'unsupported', stored_hash: sourceHash,
      next_action: 'Re-ingest from an allowlisted Markdown or text source.'
    };
  }
  try {
    const source = await inspectWikiSource(sourcePath);
    return source.source_hash === sourceHash
      ? {
          id: page.id, source_path: sourcePath, status: 'current', stored_hash: sourceHash,
          current_hash: source.source_hash, source_updated_at: source.source_updated_at
        }
      : {
          id: page.id, source_path: sourcePath, status: 'changed_on_disk', stored_hash: sourceHash,
          current_hash: source.source_hash, source_updated_at: source.source_updated_at,
          next_action: `Re-ingest source page ${page.id}.`
        };
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : undefined;
    if (code === 'ENOENT') return {
      id: page.id, source_path: sourcePath, status: 'missing_source', stored_hash: sourceHash,
      next_action: 'Restore the source file or mark the page stale.'
    };
    return {
      id: page.id, source_path: sourcePath, status: 'unreadable_source', stored_hash: sourceHash,
      next_action: 'Check source permissions, type, size, and secret-safety policy.'
    };
  }
}

export async function inspectWikiSources(
  wiki: KnowledgeWikiStore,
  sourceId?: string
): Promise<{ results: WikiSourceStatusResult[] }> {
  const pages = (await wiki.list()).filter((page) => page.kind === 'source' && (sourceId === undefined || page.id === sourceId));
  if (sourceId !== undefined && pages.length === 0) throw new Error(`Wiki source page not found: ${sourceId}`);
  const results = await Promise.all(pages.map(inspectSourcePage));
  return { results: results.sort((left, right) => left.id.localeCompare(right.id)) };
}

export async function lintWiki(
  wiki: KnowledgeWikiStore,
  options: { now?: Date; limit?: number } = {}
): Promise<{
  findings: WikiLintFinding[];
  total: number;
  truncated: boolean;
  summary: Record<WikiLintFinding['severity'], number>;
}> {
  const scan = await wiki.scan();
  const findings: WikiLintFinding[] = scan.issues.map((issue) => ({
    code: issue.code, severity: 'error', path: issue.path, message: issue.message,
    next_action: 'Repair or remove the malformed page after preserving needed content.'
  }));
  const byId = new Map<string, StoredKnowledgePage[]>();
  const byHash = new Map<string, StoredKnowledgePage[]>();
  const knownIds = new Set(scan.pages.map((page) => page.id));
  for (const page of scan.pages) {
    byId.set(page.id, [...(byId.get(page.id) ?? []), page]);
    if (page.kind === 'source') {
      const hash = page.source_hash ?? '';
      byHash.set(hash, [...(byHash.get(hash) ?? []), page]);
    }
    if (page.review_after && Date.parse(page.review_after) < (options.now ?? new Date()).getTime()) findings.push({
      code: 'review_overdue', severity: 'warning', path: page.path, page_id: page.id,
      message: `Review date has passed for ${page.id}.`, next_action: `Review Wiki page ${page.id}.`
    });
    if (page.status === 'stale' && !page.superseded_by) findings.push({
      code: 'stale_without_successor', severity: 'warning', path: page.path, page_id: page.id,
      message: `Stale page ${page.id} has no successor reference.`, next_action: 'Set superseded_by or document why no successor exists.'
    });
    if (page.kind !== 'source' && page.review_state === 'unreviewed') findings.push({
      code: 'unreviewed_derived_page', severity: 'warning', path: page.path, page_id: page.id,
      message: `Derived page ${page.id} is staged but not approved.`,
      next_action: 'Retry or resolve the matching Wiki proposal review; staged pages remain excluded from current recall.'
    });
    for (const relatedId of page.related_page_ids) {
      if (relatedId === page.id) findings.push({
        code: 'self_related_page', severity: 'warning', path: page.path, page_id: page.id,
        message: `Page ${page.id} links to itself.`, next_action: 'Remove the self-reference.'
      });
      else if (!knownIds.has(relatedId)) findings.push({
        code: 'missing_related_page', severity: 'warning', path: page.path, page_id: page.id,
        message: `Related page does not exist: ${relatedId}`,
        next_action: 'Repair or remove the related_page_ids entry.'
      });
      else {
        const related = scan.pages.find((candidate) => candidate.id === relatedId)!;
        if (related.status !== 'current' || related.review_state !== 'approved' || related.superseded_by) findings.push({
          code: 'inactive_related_page', severity: 'warning', path: page.path, page_id: page.id,
          message: `Related page is not active and approved: ${relatedId}`,
          next_action: 'Remove the relationship or review and reactivate the target page.'
        });
      }
    }
  }
  for (const [id, pages] of byId) if (pages.length > 1) findings.push({
    code: 'duplicate_page_id', severity: 'error', path: pages[0]?.path ?? '', page_id: id,
    message: `Page ID ${id} appears ${pages.length} times.`, next_action: 'Assign unique stable page IDs.'
  });
  for (const [hash, pages] of byHash) if (pages.length > 1) findings.push({
    code: 'duplicate_source_hash', severity: 'warning', path: pages[0]?.path ?? '',
    message: `Source hash ${hash} is used by ${pages.length} pages.`, next_action: 'Review whether duplicate source pages should be consolidated.'
  });
  const sourceStatuses = await Promise.all(scan.pages.filter((page) => page.kind === 'source').map(inspectSourcePage));
  for (const status of sourceStatuses.filter((entry) => entry.status !== 'current')) {
    const page = scan.pages.find((candidate) => candidate.id === status.id);
    findings.push({
      code: status.status, severity: status.status === 'changed_on_disk' ? 'warning' : 'error', path: page?.path ?? status.source_path,
      page_id: status.id, message: `Source status is ${status.status}.`, next_action: status.next_action ?? 'Inspect the source.'
    });
  }
  for (const kind of scan.empty_kinds.filter((value) => value !== 'source')) findings.push({
    code: 'empty_taxonomy', severity: 'info', path: kind, message: `Wiki taxonomy ${kind} is empty.`,
    next_action: 'No action required; publish only reviewed, evidence-backed pages.'
  });
  const order = { error: 0, warning: 1, info: 2 } as const;
  findings.sort((left, right) => order[left.severity] - order[right.severity]
    || left.code.localeCompare(right.code) || left.path.localeCompare(right.path));
  const total = findings.length;
  const limit = Math.max(0, Math.min(options.limit ?? 200, 1_000));
  const summary = { error: 0, warning: 0, info: 0 };
  for (const finding of findings) summary[finding.severity] += 1;
  return { findings: findings.slice(0, limit), total, truncated: total > limit, summary };
}
