import type { CanonicalMemoryMetadata } from './schema.js';
import type { RecallInput, RecallSource } from './runtime.js';
import { loadRecallRankingPolicy, type RecallRankingPolicy } from './recall-ranking-policy.js';

let cachedDefaultRankingPolicy: RecallRankingPolicy | undefined;
function defaultRankingPolicy(): RecallRankingPolicy {
  cachedDefaultRankingPolicy ??= loadRecallRankingPolicy();
  return cachedDefaultRankingPolicy;
}

export type RecallPlan = {
  expected_types: CanonicalMemoryMetadata['memory_type'][];
  constraints: { scope?: CanonicalMemoryMetadata['scope']; project_id?: string };
  enabled_backends: Array<RecallSource['backend']>;
  ignored_backends: Array<{ backend: RecallSource['backend']; reason: string }>;
};

type BackendAvailability = { mem0: boolean; graphiti: boolean };

function normalized(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function terms(value: string): string[] {
  return [...new Set(normalized(value).split(/[^\p{L}\p{N}_-]+/u).filter((term) => term.length > 1))];
}

export function buildRecallPlan(input: RecallInput, availability: BackendAvailability): RecallPlan {
  const query = normalized(input.query);
  const expected = new Set<CanonicalMemoryMetadata['memory_type']>();
  if (/\b(prefer|preference|user|profile|personal)\b/u.test(query)) {
    expected.add('preference');
    expected.add('profile');
  }
  if (/\b(how|run|process|procedure|workflow|steps|configure|configuration)\b/u.test(query)) {
    expected.add('procedure');
    expected.add('workflow');
    expected.add('configuration');
  }
  if (/\b(project|decision|architecture|fact|relationship|depend|when|history)\b/u.test(query)) {
    expected.add('project_fact');
    expected.add('architecture_decision');
    expected.add('entity_relationship');
  }

  const requested = input.authorities ? new Set(input.authorities) : undefined;
  const personal = [...expected].some((type) => type === 'preference' || type === 'profile');
  const project = [...expected].some((type) => !['preference', 'profile', 'temporary'].includes(type));
  const ambiguous = expected.size === 0 || (personal && project);
  const wantsMem0 = requested?.has('mem0') ?? (personal || ambiguous);
  const wantsGraphiti = requested?.has('graphiti') ?? (project || ambiguous);
  const enabled: Array<RecallSource['backend']> = [];
  const ignored: RecallPlan['ignored_backends'] = [];

  if (wantsMem0) {
    if (availability.mem0) enabled.push('mem0');
    else ignored.push({ backend: 'mem0', reason: 'requested domain authority is not configured' });
  }
  if (wantsGraphiti) {
    if (availability.graphiti) enabled.push('graphiti');
    else ignored.push({ backend: 'graphiti', reason: 'requested domain authority is not configured' });
  }
  if (input.include_ledger_fallback === true) enabled.push('ledger');
  else ignored.push({ backend: 'ledger', reason: 'stale backup fallback was not explicitly requested' });

  return {
    expected_types: [...expected],
    constraints: {
      ...(input.scope === undefined ? {} : { scope: input.scope }),
      ...(input.project_id === undefined ? {} : { project_id: input.project_id })
    },
    enabled_backends: enabled,
    ignored_backends: ignored
  };
}

function score(input: RecallInput, candidate: RecallSource, rankingPolicy: RecallRankingPolicy): { value: number; reasons: string[]; match: RecallSource['match'] } {
  const query = normalized(input.query);
  const content = normalized(candidate.content);
  const queryTerms = terms(query);
  const matchedTerms = queryTerms.filter((term) => content.includes(term));
  const weights = rankingPolicy.weights;
  let value = candidate.freshness === 'live' ? weights.live_authority : weights.stale_ledger;
  if (candidate.management === 'hippo_managed') value += weights.hippo_managed;
  const reasons: string[] = [candidate.freshness === 'live' ? 'live domain-authority result' : 'explicit stale ledger fallback'];
  if (candidate.score_details) {
    value += weights.backend_temporal_score * candidate.score_details.final_score;
    reasons.push(`deterministic temporal score ${candidate.score_details.final_score} under policy ${candidate.score_details.policy_version}`);
  }
  let match: RecallSource['match'] = 'partial';
  if (content === query || content.includes(query)) {
    value += weights.exact_phrase;
    match = 'exact_phrase';
    reasons.push('exact lexical phrase match');
  } else if (queryTerms.length > 0 && matchedTerms.length === queryTerms.length) {
    value += weights.all_terms;
    match = 'all_terms';
    reasons.push('all query terms matched');
  } else {
    value += weights.partial_term * matchedTerms.length;
    reasons.push('partial lexical match');
  }
  if (input.scope !== undefined && candidate.scope === input.scope) value += weights.scope_match;
  if (input.project_id !== undefined && candidate.project_id === input.project_id) value += weights.project_match;
  return { value, reasons, match };
}

export function rankRecallCandidates(input: RecallInput, candidates: RecallSource[], rankingPolicy?: RecallRankingPolicy): RecallSource[] {
  const activePolicy = rankingPolicy ?? defaultRankingPolicy();
  const ranked = candidates.map((candidate) => ({ candidate, ...score(input, candidate, activePolicy) }))
    .sort((left, right) => right.value - left.value
      || left.candidate.backend.localeCompare(right.candidate.backend)
      || left.candidate.id.localeCompare(right.candidate.id));
  const seen = new Set<string>();
  const selected: RecallSource[] = [];
  for (const entry of ranked) {
    const key = normalized(entry.candidate.content);
    if (seen.has(key)) continue;
    seen.add(key);
    selected.push({
      ...entry.candidate,
      match: entry.match,
      why_selected: entry.reasons.join('; ')
    });
  }
  return selected;
}
