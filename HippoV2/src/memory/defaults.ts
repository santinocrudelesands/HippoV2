import type { MemoryClassification, MemoryClassifier, MemoryPolicy, PolicyResult, RememberInput } from './runtime.js';

const secrets = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\b(?:api[_-]?key|secret|token|password)\s*[:=]\s*[^\s]{16,}/i
];

function titleFor(content: string): string {
  const line = content.trim().split(/\r?\n/, 1)[0] ?? 'Memory';
  return line.replace(/^#+\s*/, '').slice(0, 80) || 'Memory';
}

export class DeterministicMemoryClassifier implements MemoryClassifier {
  async classify(content: string, context: RememberInput): Promise<MemoryClassification> {
    const lower = content.toLocaleLowerCase();
    const personal = context.scope === 'global';
    const preference = /\b(prefer|preference|like|dislike|always answer|communication style)\b/.test(lower);
    const profile = /\b(i am|my name|my role|i work)\b/.test(lower);
    const procedure = /\b(run |command|steps?|procedure|workflow|how to|npm |pytest|build|deploy)\b/.test(lower);
    const architecture = /\b(decision|architecture|designed|source of truth)\b/.test(lower);
    const memory_type = preference ? 'preference'
      : profile ? 'profile'
        : procedure ? 'procedure'
          : architecture ? 'architecture_decision'
            : personal ? 'profile' : 'project_fact';
    const target = personal || memory_type === 'preference' || memory_type === 'profile' ? 'mem0' : 'graphiti';
    return {
      memory_type,
      confidence: 'moderate',
      canonical_memory: content,
      title: titleFor(content),
      target_backends: ['markdown', target, 'local_index'],
      reason: `Deterministic clean-slate routing selected ${memory_type} for ${context.scope} scope.`
    };
  }
}

export class SafeMemoryPolicy implements MemoryPolicy {
  async evaluate(input: RememberInput, classification: MemoryClassification): Promise<PolicyResult> {
    if (secrets.some((pattern) => pattern.test(input.content))) {
      return { decision: 'reject', reasons: ['Secret-looking content cannot be stored or projected.'] };
    }
    if (input.content.trim().length < 8) return { decision: 'skip', reasons: ['Candidate is too short to be useful.'] };
    if (input.source_refs.length === 0) return { decision: 'ask', reasons: ['A source reference is required.'] };
    if (classification.memory_type === 'temporary' || classification.confidence === 'weak') {
      return { decision: input.force ? 'store' : 'ask', reasons: ['Temporary or weak memory requires review.'] };
    }
    return { decision: 'store', reasons: ['Candidate passed deterministic safety policy.'] };
  }
}
