import assert from 'node:assert/strict';
import test from 'node:test';
import { CanonicalMemoryMetadataSchema, MemoryLedgerMetadataSchema } from './schema.js';

const validMetadata = {
  id: 'mem_20260716_001',
  title: 'Hippo Test Command',
  scope: 'repo',
  project_id: 'hippo',
  visibility: 'private',
  memory_type: 'procedure',
  status: 'active',
  review_state: 'approved',
  confidence: 'strong',
  created_at: '2026-07-16T12:00:00.000Z',
  updated_at: '2026-07-16T12:00:00.000Z',
  source_refs: ['README.md'],
  backend_refs: {
    mem0: [],
    graphiti: { episode_ids: [], fact_ids: [] }
  },
  supersedes: [],
  superseded_by: []
} as const;

test('legacy canonical metadata is read as a completed Hippo-managed ledger entry', () => {
  const result = CanonicalMemoryMetadataSchema.parse(validMetadata);

  assert.deepEqual(result, {
    ...validMetadata,
    authority: 'graphiti',
    operation_state: 'completed',
    hippo_managed: true
  });
  assert.deepEqual(MemoryLedgerMetadataSchema.parse(validMetadata), result);
});

test('ledger metadata represents pending, completed, and failed backend operations', () => {
  for (const operation_state of ['pending', 'completed', 'failed'] as const) {
    const result = MemoryLedgerMetadataSchema.parse({
      ...validMetadata,
      authority: 'graphiti',
      operation_state,
      hippo_managed: true
    });
    assert.equal(result.operation_state, operation_state);
    assert.equal(result.authority, 'graphiti');
  }
});

test('canonical memory metadata requires source references', () => {
  const { source_refs: _sourceRefs, ...missingSourceRefs } = validMetadata;

  assert.throws(() => CanonicalMemoryMetadataSchema.parse(missingSourceRefs), /source_refs/);
});

test('canonical memory metadata requires at least one source reference', () => {
  assert.throws(
    () => CanonicalMemoryMetadataSchema.parse({ ...validMetadata, source_refs: [] }),
    /source_refs/
  );
});

test('canonical memory metadata rejects invalid enum values', () => {
  assert.throws(
    () => CanonicalMemoryMetadataSchema.parse({ ...validMetadata, review_state: 'pending' }),
    /review_state/
  );
});

test('canonical memory metadata rejects unknown backend reference types', () => {
  assert.throws(
    () => CanonicalMemoryMetadataSchema.parse({
      ...validMetadata,
      backend_refs: { ...validMetadata.backend_refs, vector_database: ['record-a'] }
    }),
    /vector_database/
  );
});

test('canonical memory metadata rejects IDs with unpaired UTF-16 surrogates', () => {
  assert.throws(
    () => CanonicalMemoryMetadataSchema.parse({ ...validMetadata, id: '\ud800' }),
    /id/
  );
});

test('canonical memory metadata accepts IDs with valid supplementary characters', () => {
  assert.equal(
    CanonicalMemoryMetadataSchema.parse({ ...validMetadata, id: 'mem_🦛' }).id,
    'mem_🦛'
  );
});
