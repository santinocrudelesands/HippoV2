import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const finiteUnit = z.number().finite().min(0).max(1);
const kindPolicy = z.object({
  strength_days: z.number().finite().positive(),
  plateau_days: z.number().finite().nonnegative(),
  floor: finiteUnit,
}).strict();
const kinds = ['source', 'concept', 'entity', 'project', 'procedure', 'troubleshooting', 'decision'] as const;

export const WikiTimeDecayPolicySchema = z.object({
  policy_version: z.string().min(1),
  lexical: z.object({ coverage_weight: finiteUnit, exact_phrase_weight: finiteUnit }).strict()
    .refine((value) => Math.abs(value.coverage_weight + value.exact_phrase_weight - 1) < Number.EPSILON * 8,
      'lexical weights must sum to 1'),
  overdue_review_factor: finiteUnit,
  kinds: z.object({
    source: kindPolicy, concept: kindPolicy, entity: kindPolicy, project: kindPolicy,
    procedure: kindPolicy, troubleshooting: kindPolicy, decision: kindPolicy,
  }).strict(),
}).strict();

export type WikiTimeDecayPolicy = z.infer<typeof WikiTimeDecayPolicySchema>;
export type WikiKind = typeof kinds[number];

export async function loadWikiTimeDecayPolicy(filename?: string): Promise<WikiTimeDecayPolicy> {
  const configured = filename ?? process.env.HIPPO_WIKI_TIME_DECAY_POLICY_PATH
    ?? path.join(process.cwd(), 'config', 'wiki_time_decay_policy.json');
  try {
    return WikiTimeDecayPolicySchema.parse(JSON.parse(await readFile(configured, 'utf8')));
  } catch (error) {
    throw new Error(`Invalid Wiki time-decay policy at ${configured}: ${String(error)}`);
  }
}

export function loadWikiTimeDecayPolicySync(filename?: string): WikiTimeDecayPolicy {
  const configured = filename ?? process.env.HIPPO_WIKI_TIME_DECAY_POLICY_PATH
    ?? path.join(process.cwd(), 'config', 'wiki_time_decay_policy.json');
  try {
    return WikiTimeDecayPolicySchema.parse(JSON.parse(readFileSync(configured, 'utf8')));
  } catch (error) {
    throw new Error(`Invalid Wiki time-decay policy at ${configured}: ${String(error)}`);
  }
}
