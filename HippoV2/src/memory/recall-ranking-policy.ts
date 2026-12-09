import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const weights = z.object({
  live_authority: z.number().finite(), stale_ledger: z.number().finite(),
  hippo_managed: z.number().finite(), exact_phrase: z.number().finite(),
  all_terms: z.number().finite(), partial_term: z.number().finite(),
  scope_match: z.number().finite(), project_match: z.number().finite(),
  backend_temporal_score: z.number().finite().nonnegative()
}).strict();
const schema = z.object({ policy_version: z.string().min(1), weights }).strict();
export type RecallRankingPolicy = z.infer<typeof schema>;
export function loadRecallRankingPolicy(filename?: string): RecallRankingPolicy {
  const configured = filename ?? process.env.HIPPO_RECALL_RANKING_POLICY_PATH ?? path.join(process.cwd(), 'config', 'recall_ranking_policy.json');
  try { return schema.parse(JSON.parse(readFileSync(configured, 'utf8'))); }
  catch (error) { throw new Error(`Invalid recall ranking policy at ${configured}: ${String(error)}`); }
}
