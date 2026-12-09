import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReconciliationIssue } from './maintenance.js';

export type ReconciliationReviewDecision = {
  issue: ReconciliationIssue;
  decision: 'approve' | 'reject';
  reasons: string[];
  reviewer: 'deterministic' | 'ollama';
};

export type ReconciliationReviewResult = {
  approved: ReconciliationIssue[];
  rejected: ReconciliationReviewDecision[];
  decisions: ReconciliationReviewDecision[];
};

type ReviewerOptions = {
  mode?: 'deterministic' | 'ollama';
  model?: string;
  endpoint?: string;
  timeoutMs?: number;
};

type OllamaDecision = { decision?: unknown; reason?: unknown };

type ReviewerFileConfig = Record<string, string>;

function loadReviewerFile(cwd = process.cwd()): ReviewerFileConfig {
  const path = join(cwd, '.env.reconcile');
  if (!existsSync(path)) return {};
  const values: ReviewerFileConfig = {};
  for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/u.exec(line);
    if (!match?.[1] || match[2] === undefined) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/u, '').trim();
    values[match[1]] = value;
  }
  return values;
}

function configured(file: ReviewerFileConfig, name: string): string | undefined {
  return process.env[name]?.trim() || file[name]?.trim() || undefined;
}

function deterministicReview(issue: ReconciliationIssue): ReconciliationReviewDecision {
  if (issue.state === 'uncheckable' || issue.state === 'orphan') {
    return { issue, decision: 'reject', reasons: [`${issue.state} issues cannot be safely repaired automatically.`], reviewer: 'deterministic' };
  }
  if (issue.backend !== 'mem0' && issue.backend !== 'graphiti') {
    return { issue, decision: 'reject', reasons: ['Unsupported backend.'], reviewer: 'deterministic' };
  }
  if (issue.state === 'stale' && issue.backend !== 'mem0') {
    return { issue, decision: 'reject', reasons: ['Only duplicate Mem0 references have a deterministic cleanup path.'], reviewer: 'deterministic' };
  }
  if (issue.state === 'missing') {
    const refs = issue.missing_refs;
    const hasKnownMissingRefs = Boolean(refs && (
      (refs.memory_ids?.length ?? 0) > 0 ||
      (refs.episode_ids?.length ?? 0) > 0 ||
      (refs.fact_ids?.length ?? 0) > 0
    ));
    return {
      issue,
      decision: 'approve',
      reasons: [hasKnownMissingRefs ? 'Only explicitly missing projection references will be replaced.' : 'The canonical record is missing its expected projection; backend re-projection is bounded to this canonical record.'],
      reviewer: 'deterministic'
    };
  }
  if (issue.state === 'stale') {
    return { issue, decision: 'approve', reasons: ['Duplicate Mem0 references will be deduplicated without deleting the live memory.'], reviewer: 'deterministic' };
  }
  return { issue, decision: 'reject', reasons: ['No safe automatic repair rule exists for this issue.'], reviewer: 'deterministic' };
}

async function ollamaReview(issue: ReconciliationIssue, options: Required<Pick<ReviewerOptions, 'model' | 'endpoint' | 'timeoutMs'>>): Promise<ReconciliationReviewDecision> {
  const guard = deterministicReview(issue);
  if (guard.decision === 'reject') return guard;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const response = await fetch(options.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: options.model,
        stream: false,
        format: 'json',
        messages: [
          { role: 'system', content: 'You review memory projection repair suggestions. Approve only a narrow, non-destructive repair that preserves the canonical record and valid backend references. Reject anything destructive, ambiguous, unsupported, or inconsistent. Return JSON only: {"decision":"approve"|"reject","reason":"short reason"}.' },
          { role: 'user', content: JSON.stringify({ issue, deterministic_guard: guard.reasons }) }
        ],
        options: { temperature: 0 }
      })
    });
    if (!response.ok) throw new Error(`Ollama reviewer HTTP ${response.status}`);
    const payload = await response.json() as { message?: { content?: string } };
    const parsed = JSON.parse(payload.message?.content ?? '') as OllamaDecision;
    if (parsed.decision !== 'approve' && parsed.decision !== 'reject') throw new Error('Ollama reviewer returned an invalid decision.');
    return {
      issue,
      decision: parsed.decision,
      reasons: [typeof parsed.reason === 'string' && parsed.reason.trim() ? parsed.reason.trim() : 'Ollama reviewer returned no reason.'],
      reviewer: 'ollama'
    };
  } catch (error) {
    return { issue, decision: 'reject', reasons: [`Ollama review unavailable or invalid: ${error instanceof Error ? error.message : String(error)}`], reviewer: 'ollama' };
  } finally {
    clearTimeout(timer);
  }
}

export async function reviewReconciliationIssues(issues: ReconciliationIssue[], options: ReviewerOptions = {}): Promise<ReconciliationReviewResult> {
  const file = loadReviewerFile();
  const configuredMode = configured(file, 'HIPPO_RECONCILE_REVIEW_MODE');
  const mode = options.mode ?? (configuredMode === 'deterministic' ? 'deterministic' : 'ollama');
  const configuredTimeout = Number(configured(file, 'HIPPO_RECONCILE_REVIEW_TIMEOUT_MS') ?? 15_000);
  const decisions: ReconciliationReviewDecision[] = [];
  for (const issue of issues) {
    decisions.push(mode === 'ollama'
      ? await ollamaReview(issue, {
        model: options.model ?? configured(file, 'HIPPO_RECONCILE_REVIEW_MODEL') ?? 'qwen2.5:7b-instruct',
        endpoint: options.endpoint ?? configured(file, 'HIPPO_RECONCILE_REVIEW_ENDPOINT') ?? 'http://127.0.0.1:11434/api/chat',
        timeoutMs: options.timeoutMs ?? (Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 15_000)
      })
      : deterministicReview(issue));
  }
  return {
    approved: decisions.filter((decision) => decision.decision === 'approve').map((decision) => decision.issue),
    rejected: decisions.filter((decision) => decision.decision === 'reject'),
    decisions
  };
}
