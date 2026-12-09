import type { MemoryDecision } from './schemas.js';

export function validateDecision(d: MemoryDecision): MemoryDecision {
  if (d.sensitivity === 'secret' || d.type === 'secret') return { ...d, decision: 'skip', backend: 'none', canonical_memory: null, reason: 'Rejected by policy: secret or credential-like content.' };
  if (d.confidence < 0.7) return { ...d, decision: d.sensitivity === 'personal' ? 'ask' : 'skip', backend: 'none', reason: 'Rejected by policy: low classifier confidence.' };
  if (d.conflict && d.conflict_policy !== 'supersedes_existing') return { ...d, decision: 'ask', backend: 'none', reason: 'Requires review: memory conflicts with existing memory.' };
  if (d.type === 'temporary') return { ...d, decision: 'skip', backend: 'none', reason: 'Rejected by policy: temporary context should not be stored.' };
  if (d.type === 'unknown') return { ...d, decision: 'ask', backend: 'none', reason: 'Requires review: unknown memory type.' };
  if (d.decision !== 'store') return { ...d, backend: 'none' };
  if ((d.type === 'preference' || d.type === 'user_profile') && d.backend !== 'mem0' && d.backend !== 'both') return { ...d, backend: 'mem0', reason: 'Backend corrected by policy: user-level memory belongs in mem0.' };
  if (['project_config', 'procedure', 'decision', 'bug_root_cause', 'entity_fact'].includes(d.type) && d.backend !== 'graphiti' && d.backend !== 'both') return { ...d, backend: 'graphiti', reason: 'Backend corrected by policy: project/entity memory belongs in Graphiti.' };
  if (d.decision === 'store' && !d.canonical_memory) return { ...d, decision: 'skip', backend: 'none', reason: 'Rejected by policy: store decision lacks canonical memory.' };
  return d;
}
