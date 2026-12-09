import { z } from 'zod';

export type Scope = 'global' | 'project' | 'repo' | 'session';
export type SourceKind = 'user_message' | 'assistant_summary' | 'tool_result' | 'explicit';
export type Backend = 'mem0' | 'graphiti' | 'both' | 'none';
export type MemoryType = 'session' | 'temporary_tool_output' | 'bug_hypothesis' | 'preference' | 'user_profile' | 'project_config' | 'procedure' | 'decision' | 'bug_root_cause' | 'entity_fact' | 'temporary' | 'secret' | 'unknown';
export type Sensitivity = 'safe' | 'personal' | 'secret' | 'unknown';
export type ConflictPolicy = 'none' | 'supersedes_existing' | 'conflicts_with_existing' | 'needs_review';

export type MemoryDecision = {
  decision: 'store' | 'skip' | 'ask' | 'forget';
  backend: Backend;
  type: MemoryType;
  confidence: number;
  canonical_memory: string | null;
  scope: Scope;
  entities: string[];
  sensitivity: Sensitivity;
  conflict: boolean;
  conflict_policy: ConflictPolicy;
  dedupe_key: string | null;
  reason: string;
};

export type ClassifierInput = {
  candidate: string;
  source: {
    kind: SourceKind;
    timestamp: string;
    scope_hint?: Scope;
    project?: string;
    explicit_remember_request?: boolean;
  };
  context?: {
    current_task?: string;
    known_backends?: string[];
    existing_related_memories?: Array<{ backend: 'mem0' | 'graphiti'; content: string; id?: string }>;
  };
};

export type RecallIntent = {
  include_mem0: boolean;
  include_graphiti: boolean;
  expected_types: Array<Exclude<MemoryType, 'temporary' | 'secret' | 'unknown'>>;
  reason: string;
};

export type DreamActionKind = 'remember_consolidated' | 'delete_mem0' | 'delete_graphiti_episode' | 'report_only';
export type DreamActionSafety = 'safe' | 'needs_approval' | 'dangerous';

export type DreamAction = {
  id: string;
  kind: DreamActionKind;
  backend?: 'mem0' | 'graphiti' | 'both';
  safety: DreamActionSafety;
  apply_all_eligible: boolean;
  reason: string;
  source_ids: string[];
  episode_ids?: string[];
  proposed_content?: string;
  target_scope?: Scope;
  target_project_id?: string;
  blocked_reason?: string;
};

export type AmnesiaMode = 'preview' | 'apply';
export type AmnesiaCandidateKind = 'mem0_memory' | 'graphiti_fact' | 'graphiti_episode';

export type DreamReview = {
  id: string;
  created_at: string;
  expires_at: string;
  window_start: string;
  window_end: string;
  scope: Scope;
  project_id?: string;
  status: 'pending' | 'applied' | 'expired';
  summary: string[];
  actions: DreamAction[];
  blocked_actions: DreamAction[];
  warnings: string[];
};

export const ScopeSchema = z.enum(['global', 'project', 'repo', 'session']);
export const SourceKindSchema = z.enum(['user_message', 'assistant_summary', 'tool_result', 'explicit']);
export const BackendSchema = z.enum(['mem0', 'graphiti', 'both', 'none']);

export const MemoryDecisionSchema = z.object({
  decision: z.enum(['store', 'skip', 'ask', 'forget']),
  backend: BackendSchema,
  type: z.enum(['session', 'temporary_tool_output', 'bug_hypothesis', 'preference', 'user_profile', 'project_config', 'procedure', 'decision', 'bug_root_cause', 'entity_fact', 'temporary', 'secret', 'unknown']),
  confidence: z.number().min(0).max(1),
  canonical_memory: z.string().nullable(),
  scope: ScopeSchema,
  entities: z.array(z.string()),
  sensitivity: z.enum(['safe', 'personal', 'secret', 'unknown']),
  conflict: z.boolean(),
  conflict_policy: z.enum(['none', 'supersedes_existing', 'conflicts_with_existing', 'needs_review']),
  dedupe_key: z.string().nullable(),
  reason: z.string()
});

export const ClassifierInputSchema = z.object({
  candidate: z.string(),
  source: z.object({
    kind: SourceKindSchema,
    timestamp: z.string(),
    scope_hint: ScopeSchema.optional(),
    project: z.string().optional(),
    explicit_remember_request: z.boolean().optional()
  }),
  context: z.object({
    current_task: z.string().optional(),
    known_backends: z.array(z.string()).optional(),
    existing_related_memories: z.array(z.object({ backend: z.enum(['mem0', 'graphiti']), content: z.string(), id: z.string().optional() })).optional()
  }).optional()
});

export const RecallIntentSchema = z.object({
  include_mem0: z.boolean(),
  include_graphiti: z.boolean(),
  expected_types: z.array(z.enum(['session', 'temporary_tool_output', 'bug_hypothesis', 'preference', 'user_profile', 'project_config', 'procedure', 'decision', 'bug_root_cause', 'entity_fact'])),
  reason: z.string()
});

export const RememberInputSchema = z.object({
  content: z.string().min(1),
  scope: ScopeSchema.default('project'),
  project_id: z.string().optional(),
  source: SourceKindSchema.default('explicit'),
  current_task: z.string().optional(),
  importance: z.number().min(0).max(10).optional(),
  force: z.boolean().default(false)
});

export const ClassifyToolInputSchema = z.object({
  content: z.string().min(1),
  scope: ScopeSchema.default('project'),
  project_id: z.string().optional(),
  source: SourceKindSchema.default('explicit'),
  current_task: z.string().optional()
});

export const RecallInputSchema = z.object({
  query: z.string().min(1),
  scope: ScopeSchema.default('project'),
  project_id: z.string().optional(),
  budget_tokens: z.number().int().min(100).max(4000).default(500),
  debug: z.boolean().default(false)
});

export const DreamReviewInputSchema = z.object({
  scope: ScopeSchema.default('project'),
  project_id: z.string().optional(),
  focus: z.enum(['all', 'duplicates', 'diagnostics']).default('all'),
  hours: z.number().int().min(1).max(168).default(24),
  limit: z.number().int().min(1).max(500).default(100)
});

export const DreamApplyInputSchema = z.object({
  review_id: z.string().min(1),
  action_ids: z.array(z.string().min(1)).optional(),
  apply_all_safe: z.boolean().default(false),
  confirm: z.boolean()
});

export const AmnesiaCandidateSchema = z.object({
  ref: z.string().min(1),
  kind: z.enum(['mem0_memory', 'graphiti_fact', 'graphiti_episode']),
  backend: z.enum(['mem0', 'graphiti']),
  id: z.string().min(1),
  summary: z.string().optional()
});

export const AmnesiaInputSchema = z.object({
  topic: z.string().min(1),
  mode: z.enum(['preview', 'apply']).default('preview'),
  scope: ScopeSchema.default('project'),
  project_id: z.string().optional(),
  max_mem0: z.number().int().min(1).max(50).default(20),
  max_graphiti_facts: z.number().int().min(1).max(50).default(20),
  max_graphiti_nodes: z.number().int().min(0).max(25).default(10),
  candidates: z.array(AmnesiaCandidateSchema).optional(),
  confirm: z.boolean().default(false)
});
