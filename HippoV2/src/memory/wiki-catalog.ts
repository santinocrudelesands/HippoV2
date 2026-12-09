import type { KnowledgePage, KnowledgeWikiStore } from './wiki.js';
import { basename } from 'node:path';
import { lintWiki } from './wiki-inspection.js';

const kinds: KnowledgePage['kind'][] = ['source', 'concept', 'entity', 'project', 'procedure', 'decision', 'troubleshooting'];
const folders: Record<KnowledgePage['kind'], string> = {
  source: 'sources', concept: 'concepts', entity: 'entities', project: 'projects',
  procedure: 'procedures', decision: 'decisions', troubleshooting: 'troubleshooting'
};

export type WikiCatalogPage = {
  id: string;
  kind: KnowledgePage['kind'];
  title: string;
  status: 'current' | 'stale';
  last_verified_at: string;
  summary: string;
  path: string;
  provenance_level: KnowledgePage['provenance_level'];
  review_state: KnowledgePage['review_state'];
  evidence_refs: string[];
  related_page_ids: string[];
};

export type WikiCatalog = {
  counts: Record<KnowledgePage['kind'], number>;
  malformed_count: number;
  ledger: { memories: number; memory_proposals: number; wiki_proposals: number };
  lint_summary: { error: number; warning: number; info: number };
  pages: WikiCatalogPage[];
};

function summary(body: string): string {
  const normalized = body.replace(/\s+/gu, ' ').trim();
  return normalized.length <= 160 ? normalized : `${normalized.slice(0, 157)}...`;
}

export async function buildWikiCatalog(
  wiki: KnowledgeWikiStore,
  ledgerCounts: { memory_count?: number; memory_proposal_count?: number; wiki_proposal_count?: number } = {}
): Promise<WikiCatalog> {
  const scan = await wiki.scan();
  const lint = await lintWiki(wiki, { limit: 0 });
  const kindCounts = Object.fromEntries(kinds.map((kind) => [kind, 0])) as Record<KnowledgePage['kind'], number>;
  for (const page of scan.pages) kindCounts[page.kind] += 1;
  return {
    counts: kindCounts,
    malformed_count: scan.issues.length,
    lint_summary: lint.summary,
    ledger: {
      memories: ledgerCounts.memory_count ?? 0,
      memory_proposals: ledgerCounts.memory_proposal_count ?? 0,
      wiki_proposals: ledgerCounts.wiki_proposal_count ?? 0
    },
    pages: scan.pages.map((page) => ({
      id: page.id,
      kind: page.kind,
      title: page.title,
      status: page.status,
      last_verified_at: page.last_verified_at,
      summary: summary(page.body),
      path: `${folders[page.kind]}/${basename(page.path)}`,
      provenance_level: page.provenance_level,
      review_state: page.review_state,
      evidence_refs: page.evidence_refs,
      related_page_ids: page.related_page_ids
    }))
  };
}
