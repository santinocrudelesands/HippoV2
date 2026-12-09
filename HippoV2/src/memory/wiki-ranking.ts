import type { WikiKind, WikiTimeDecayPolicy } from './wiki-policy.js';

export type WikiTemporalMode = 'current' | 'historical';
export type WikiRankablePage = {
  id: string; kind: WikiKind; title: string; body: string; source_path?: string; source_hash?: string;
  ingested_at: string; status: 'current' | 'stale'; source_updated_at?: string;
  last_verified_at?: string; review_after?: string; valid_from?: string; valid_to?: string;
  superseded_by?: string; review_state?: 'unreviewed' | 'approved' | 'disputed';
};
export type WikiScoreDetails = {
  policy_version: string; lexical_relevance: number; coverage: number; exact_phrase: 0 | 1;
  freshness: number; review_factor: number; age_days: number; final_score: number;
};
export type ScoredWikiPage<T extends WikiRankablePage = WikiRankablePage> = {
  page: T; score: number; score_details: WikiScoreDetails;
};

const parseTime = (value: unknown): number | undefined => {
  if (typeof value !== 'string') return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};
export function normalizeWikiQuery(value: string): string[] {
  return [...new Set(value.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [])].sort();
}
export function wikiLexicalRelevance(page: Pick<WikiRankablePage, 'title' | 'body'>, query: string, policy: WikiTimeDecayPolicy) {
  const terms = normalizeWikiQuery(query);
  if (terms.length === 0) return { coverage: 0, exact_phrase: 0 as const, lexical_relevance: 0 };
  const haystack = `${page.title}\n${page.body}`.toLowerCase();
  const matched = terms.filter((term) => haystack.includes(term)).length;
  const coverage = matched / terms.length;
  const normalizedQuery = query.trim().toLowerCase();
  const exact_phrase: 0 | 1 = normalizedQuery.length > 0 && haystack.includes(normalizedQuery) ? 1 : 0;
  return { coverage, exact_phrase, lexical_relevance: policy.lexical.coverage_weight * coverage + policy.lexical.exact_phrase_weight * exact_phrase };
}
export function scoreWikiPage<T extends WikiRankablePage>(page: T, query: string, now: Date, policy: WikiTimeDecayPolicy): ScoredWikiPage<T> {
  const lexical = wikiLexicalRelevance(page, query, policy);
  const anchor = parseTime(page.last_verified_at) ?? parseTime(page.source_updated_at) ?? parseTime(page.ingested_at) ?? now.getTime();
  const age_days = Math.max(0, (now.getTime() - anchor) / 86_400_000);
  const kind = policy.kinds[page.kind];
  const effectiveAge = Math.max(0, age_days - kind.plateau_days);
  const raw = Math.exp(-effectiveAge / kind.strength_days);
  const freshness = kind.floor + (1 - kind.floor) * raw;
  const review = parseTime(page.review_after);
  const review_factor = review !== undefined && review < now.getTime() ? policy.overdue_review_factor : 1;
  const final_score = lexical.lexical_relevance * freshness * review_factor;
  return { page, score: final_score, score_details: { policy_version: policy.policy_version, ...lexical, freshness, review_factor, age_days, final_score } };
}
export function rankWikiPages<T extends WikiRankablePage>(pages: T[], query: string, now: Date, policy: WikiTimeDecayPolicy, mode: WikiTemporalMode): ScoredWikiPage<T>[] {
  const instant = now.getTime();
  return pages.filter((page) => {
    if (mode === 'historical') return true;
    const from = parseTime(page.valid_from); const to = parseTime(page.valid_to);
    return page.status === 'current' && !page.superseded_by && page.review_state !== 'unreviewed' && page.review_state !== 'disputed'
      && (from === undefined || from <= instant) && (to === undefined || to > instant);
  }).map((page) => scoreWikiPage(page, query, now, policy))
    .filter((entry) => entry.score_details.lexical_relevance > 0)
    .sort((a, b) => b.score - a.score
      || b.score_details.lexical_relevance - a.score_details.lexical_relevance
      || (parseTime(b.page.last_verified_at) ?? parseTime(b.page.ingested_at) ?? 0) - (parseTime(a.page.last_verified_at) ?? parseTime(a.page.ingested_at) ?? 0)
      || (a.page.source_hash ?? '').localeCompare(b.page.source_hash ?? '')
      || a.page.id.localeCompare(b.page.id));
}
