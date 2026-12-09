import { z } from 'zod';

export const CanonicalMemoryTypeSchema = z.enum([
  'preference',
  'profile',
  'procedure',
  'architecture_decision',
  'project_fact',
  'entity_relationship',
  'bug_root_cause',
  'configuration',
  'workflow',
  'temporary'
]);

export const MemoryAuthoritySchema = z.enum(['mem0', 'graphiti', 'ledger']);
export const MemoryOperationStateSchema = z.enum(['pending', 'completed', 'failed']);

export const CanonicalMemoryBackendRefsSchema = z.object({
  mem0: z.array(z.string().min(1)),
  graphiti: z.object({
    episode_ids: z.array(z.string().min(1)),
    fact_ids: z.array(z.string().min(1))
  }).strict()
}).strict();

const optionalTimestamp = z.string().datetime({ offset: true }).nullable().optional();

function isWellFormedUnicode(value: string): boolean {
  return Array.from(value).every((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint < 0xd800 || codePoint > 0xdfff);
  });
}

export const CanonicalMemoryIdSchema = z.string()
  .min(1)
  .refine(isWellFormedUnicode, 'ID must contain well-formed Unicode.')
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 180, 'ID is too long for a ledger filename.');

const MemoryLedgerMetadataObjectSchema = z.object({
  id: CanonicalMemoryIdSchema,
  title: z.string().min(1),
  scope: z.enum(['global', 'project', 'repo', 'session']),
  project_id: z.string().min(1).optional(),
  visibility: z.enum(['private', 'project', 'team']),
  memory_type: CanonicalMemoryTypeSchema,
  status: z.enum(['proposed', 'active', 'archived', 'superseded', 'expired']),
  review_state: z.enum(['unreviewed', 'approved', 'rejected']),
  confidence: z.enum(['strong', 'moderate', 'weak']),
  created_at: z.string().datetime({ offset: true }),
  updated_at: z.string().datetime({ offset: true }),
  review_after: optionalTimestamp,
  expires_at: optionalTimestamp,
  source_refs: z.array(z.string().min(1)).min(1),
  backend_refs: CanonicalMemoryBackendRefsSchema,
  authority: MemoryAuthoritySchema,
  operation_state: MemoryOperationStateSchema,
  hippo_managed: z.boolean(),
  last_backend_error: z.string().max(240).optional(),
  supersedes: z.array(z.string().min(1)).default([]),
  superseded_by: z.array(z.string().min(1)).default([])
}).strict();

function legacyAuthority(memoryType: unknown): z.infer<typeof MemoryAuthoritySchema> {
  return memoryType === 'preference' || memoryType === 'profile' ? 'mem0'
    : memoryType === 'temporary' ? 'ledger'
      : 'graphiti';
}

/**
 * Durable operation-ledger metadata. The preprocess defaults let existing
 * canonical Markdown records migrate in place without rewriting them eagerly.
 */
export const MemoryLedgerMetadataSchema = z.preprocess((value) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  return {
    ...record,
    authority: record.authority ?? legacyAuthority(record.memory_type),
    operation_state: record.operation_state ?? 'completed',
    hippo_managed: record.hippo_managed ?? true
  };
}, MemoryLedgerMetadataObjectSchema);

/** @deprecated Compatibility alias while callers migrate to ledger terminology. */
export const CanonicalMemoryMetadataSchema = MemoryLedgerMetadataSchema;
export type MemoryLedgerMetadata = z.infer<typeof MemoryLedgerMetadataSchema>;
/** @deprecated Compatibility alias. */
export type CanonicalMemoryMetadata = MemoryLedgerMetadata;
