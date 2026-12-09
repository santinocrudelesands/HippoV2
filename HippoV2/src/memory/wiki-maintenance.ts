import { lintWiki } from './wiki-inspection.js';
import type { WikiPageProposalStore } from './wiki-proposals.js';
import type { KnowledgeWikiStore } from './wiki.js';

export type WikiMaintenanceAction = {
  code: string;
  priority: number;
  target_id?: string;
  reason: string;
  next_action: string;
};

export async function buildWikiMaintenance(
  wiki: KnowledgeWikiStore,
  proposals: WikiPageProposalStore,
  options: { now?: Date; limit?: number; proposalMaxAgeDays?: number } = {}
): Promise<{ actions: WikiMaintenanceAction[]; total: number; truncated: boolean }> {
  const now = options.now ?? new Date();
  const lint = await lintWiki(wiki, { now, limit: 1_000 });
  const severityPriority = { error: 0, warning: 10, info: 30 } as const;
  const actions: WikiMaintenanceAction[] = lint.findings
    .filter((finding) => finding.code !== 'empty_taxonomy')
    .map((finding) => ({
      code: finding.code,
      priority: severityPriority[finding.severity],
      ...(finding.page_id ? { target_id: finding.page_id } : {}),
      reason: finding.message,
      next_action: finding.next_action
    }));
  const maxAge = Math.max(1, options.proposalMaxAgeDays ?? 30) * 86_400_000;
  for (const proposal of await proposals.list()) {
    if (proposal.review_state === 'unreviewed' && now.getTime() - Date.parse(proposal.created_at) > maxAge) actions.push({
      code: 'aged_wiki_proposal', priority: 20, target_id: proposal.id,
      reason: `Wiki proposal ${proposal.id} has waited more than ${options.proposalMaxAgeDays ?? 30} days.`,
      next_action: `Review Wiki proposal ${proposal.id}.`
    });
  }
  actions.sort((left, right) => left.priority - right.priority || left.code.localeCompare(right.code)
    || (left.target_id ?? '').localeCompare(right.target_id ?? ''));
  const total = actions.length;
  const limit = Math.max(0, Math.min(options.limit ?? 50, 500));
  return { actions: actions.slice(0, limit), total, truncated: total > limit };
}
