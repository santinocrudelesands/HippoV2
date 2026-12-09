import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DreamAction, DreamReview, Scope } from './schemas.js';

export type DreamMemory = {
  backend: 'mem0' | 'graphiti';
  id: string;
  content: string;
  created_at?: string;
  episode_ids?: string[];
};

export type DreamReviewOptions = {
  scope: Scope;
  project_id?: string;
  focus: 'all' | 'duplicates' | 'diagnostics';
  limit: number;
  hours?: number;
  now?: Date;
};

const REVIEW_TTL_MS = 24 * 60 * 60 * 1000;
const STATE_DIR = process.env.HIPPO_DREAM_STATE_DIR ?? join(process.cwd(), '.state', 'dream-reviews');

export function normalizeDreamText(value: string) {
  return value.toLowerCase().trim().replace(/^[-*]\s+/, '').replace(/[`"']/g, '').replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
}

export function isDiagnosticMemory(value: string) {
  return /\b(diagnostic marker|live-test|importance-live-test|e2e|test marker)\b/i.test(value);
}

export function filterDreamMemoriesByWindow(memories: DreamMemory[], start: Date, end: Date) {
  return memories.filter((memory) => {
    if (!memory.created_at) return false;
    const createdAt = new Date(memory.created_at).getTime();
    return Number.isFinite(createdAt) && createdAt >= start.getTime() && createdAt <= end.getTime();
  });
}

function reviewPath(reviewId: string) {
  return join(STATE_DIR, `${reviewId}.json`);
}

function nextId(prefix: string, index: number) {
  return `${prefix}-${String(index + 1).padStart(3, '0')}`;
}

function makeReviewId(now: Date) {
  return `dream-${now.toISOString().replace(/[^0-9]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function saveDreamReview(review: DreamReview) {
  const path = reviewPath(review.id);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(review, null, 2)}\n`, 'utf8');
}

export async function loadDreamReview(reviewId: string): Promise<DreamReview> {
  return JSON.parse(await readFile(reviewPath(reviewId), 'utf8')) as DreamReview;
}

export async function markDreamReviewApplied(review: DreamReview) {
  const updated = { ...review, status: 'applied' as const };
  await saveDreamReview(updated);
  return updated;
}

export function buildDreamReview(memories: DreamMemory[], options: DreamReviewOptions): DreamReview {
  const now = options.now ?? new Date();
  const windowStart = new Date(now.getTime() - (options.hours ?? 24) * 60 * 60 * 1000);
  const windowedMemories = filterDreamMemoriesByWindow(memories, windowStart, now).slice(0, options.limit);
  const actions: DreamAction[] = [];
  const blocked_actions: DreamAction[] = [];
  const warnings: string[] = [];
  const seen = new Map<string, DreamMemory[]>();

  for (const memory of windowedMemories) {
    const key = normalizeDreamText(memory.content);
    if (!key) continue;
    const group = seen.get(key) ?? [];
    group.push(memory);
    seen.set(key, group);
  }

  if (options.focus === 'all' || options.focus === 'duplicates') {
    for (const group of seen.values()) {
      if (group.length < 2) continue;
      const mem0Duplicates = group.filter((item) => item.backend === 'mem0').slice(1);
      for (const item of mem0Duplicates) {
        blocked_actions.push({
          id: nextId('blocked', blocked_actions.length),
          kind: 'delete_mem0',
          backend: 'mem0',
          safety: 'safe',
          apply_all_eligible: false,
          source_ids: [item.id],
          reason: 'Exact duplicate Mem0 memory can be deleted after replacement is verified.',
          blocked_reason: 'Mem0 delete support is not configured in Hippo yet.'
        });
      }

      if (group.some((item) => item.backend === 'graphiti')) {
        actions.push({
          id: nextId('action', actions.length),
          kind: 'report_only',
          backend: 'graphiti',
          safety: 'needs_approval',
          apply_all_eligible: false,
          source_ids: group.map((item) => item.id),
          reason: 'Duplicate Graphiti facts should usually be superseded or summarized rather than deleted.'
        });
      }
    }
  }

  if (options.focus === 'all' || options.focus === 'diagnostics') {
    for (const memory of windowedMemories) {
      if (!isDiagnosticMemory(memory.content)) continue;
      const action: DreamAction = {
        id: nextId(memory.backend === 'mem0' ? 'blocked' : 'action', memory.backend === 'mem0' ? blocked_actions.length : actions.length),
        kind: memory.backend === 'mem0' ? 'delete_mem0' : memory.episode_ids?.length ? 'delete_graphiti_episode' : 'report_only',
        backend: memory.backend,
        safety: 'needs_approval',
        apply_all_eligible: false,
        source_ids: [memory.id],
        ...(memory.episode_ids?.length ? { episode_ids: memory.episode_ids } : {}),
        reason: memory.backend === 'mem0'
          ? 'Diagnostic/test memory is a cleanup candidate but requires explicit approval.'
          : memory.episode_ids?.length
            ? 'Diagnostic/test Graphiti fact can be deleted by removing its source episode after explicit approval.'
            : 'Diagnostic/test Graphiti fact is a cleanup candidate, but fact recall does not provide an episode UUID for safe deletion yet.'
      };
      if (memory.backend === 'mem0') blocked_actions.push({ ...action, blocked_reason: 'Mem0 delete support is not configured in Hippo yet.' });
      else actions.push(action);
    }
  }

  if (!actions.length && !blocked_actions.length) warnings.push('No cleanup candidates found in the selected time window. Broader Mem0 list/export support will improve cross-backend coverage.');

  return {
    id: makeReviewId(now),
    created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + REVIEW_TTL_MS).toISOString(),
    window_start: windowStart.toISOString(),
    window_end: now.toISOString(),
    scope: options.scope,
    ...(options.project_id ? { project_id: options.project_id } : {}),
    status: 'pending',
    summary: [
      `Reviewed ${windowedMemories.length} memory candidates created between ${windowStart.toISOString()} and ${now.toISOString()}.`,
      `Proposed ${actions.length} executable action(s) and ${blocked_actions.length} blocked action(s).`
    ],
    actions,
    blocked_actions,
    warnings
  };
}

export function selectDreamActions(review: DreamReview, input: { action_ids?: string[]; apply_all_safe: boolean; confirm: boolean }) {
  if (!input.confirm) throw new Error('dream_apply requires confirm=true.');
  if (review.status !== 'pending') throw new Error(`Dream review is not pending: ${review.status}.`);
  if (Date.now() > new Date(review.expires_at).getTime()) throw new Error('Dream review expired; run dream_review again.');
  if (input.action_ids?.length && input.apply_all_safe) throw new Error('Use action_ids or apply_all_safe, not both.');
  const selected = input.action_ids?.length
    ? review.actions.filter((action) => input.action_ids?.includes(action.id))
    : input.apply_all_safe
      ? review.actions.filter((action) => action.safety === 'safe' && action.apply_all_eligible)
      : [];
  if (!selected.length) throw new Error('No executable dream actions selected.');
  return selected;
}

export function dedupeDreamEpisodeDeletes(actions: DreamAction[]) {
  const seenEpisodeIds = new Set<string>();
  const selected: DreamAction[] = [];
  const skipped: Array<{ action_id: string; reason: string }> = [];

  for (const action of actions) {
    const episodeId = action.kind === 'delete_graphiti_episode' ? action.episode_ids?.[0] : undefined;
    if (episodeId) {
      if (seenEpisodeIds.has(episodeId)) {
        skipped.push({ action_id: action.id, reason: `Duplicate Graphiti episode delete skipped; episode ${episodeId} is already selected.` });
        continue;
      }
      seenEpisodeIds.add(episodeId);
    }
    selected.push(action);
  }

  return { selected, skipped };
}
