import type { AuditLog } from './audit.js';
import { safeFailure } from './errors.js';
import type { MemoryBackendAdapters } from './runtime.js';
import type { StoredCanonicalMemoryRecord, MarkdownMemoryStore } from './store.js';

export type ForgetCandidate = {
  id: string;
  title: string;
  path: string;
  status: string;
  backend_refs: StoredCanonicalMemoryRecord['metadata']['backend_refs'];
};
export type ForgetAction = { id: string; action: 'archive' | 'hard_delete' };
export type ReconciliationIssue = {
  canonical_id: string;
  backend: 'mem0' | 'graphiti';
  state: 'missing' | 'stale' | 'orphan' | 'uncheckable';
  reason: string;
  missing_refs?: { memory_ids?: string[]; episode_ids?: string[]; fact_ids?: string[] };
};

export class MemoryMaintenance {
  constructor(
    private readonly store: MarkdownMemoryStore,
    private readonly adapters: MemoryBackendAdapters = {},
    private readonly now: () => string = () => new Date().toISOString(),
    private readonly audit?: AuditLog
  ) {}

  async previewForget(query: string): Promise<ForgetCandidate[]> {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return [];
    return (await this.store.list({ status: 'active' }))
      .filter((record) => `${record.metadata.title}\n${record.body}`.toLocaleLowerCase().includes(needle))
      .map((record) => ({
        id: record.metadata.id,
        title: record.metadata.title,
        path: record.path,
        status: record.metadata.status,
        backend_refs: structuredClone(record.metadata.backend_refs)
      }));
  }

  async applyForget(action: ForgetAction, confirmed: boolean): Promise<{ status: 'archived' | 'deleted'; id: string }> {
    if (!confirmed) throw new Error('Explicit confirmation is required for memory mutation.');
    const record = await this.store.readById(action.id);
    if (action.action === 'archive') {
      let pending = await this.store.update({
        ...record,
        metadata: { ...record.metadata, operation_state: 'pending', last_backend_error: undefined, updated_at: this.now() }
      });
      try {
        if (pending.metadata.authority === 'mem0' && pending.metadata.backend_refs.mem0.length > 0) {
          if (!this.adapters.mem0?.delete) throw new Error('Mem0 deletion is unavailable; live memory was retained.');
          await this.adapters.mem0.delete(pending.metadata.backend_refs.mem0);
          pending = await this.store.update({
            metadata: { ...pending.metadata, backend_refs: { ...pending.metadata.backend_refs, mem0: [] }, updated_at: this.now() },
            body: pending.body
          });
        }
        const graphitiRefs = pending.metadata.backend_refs.graphiti;
        if (pending.metadata.authority === 'graphiti' && (graphitiRefs.episode_ids.length > 0 || graphitiRefs.fact_ids.length > 0)) {
          if (!this.adapters.graphiti?.delete) throw new Error('Graphiti deletion is unavailable; live memory was retained.');
          await this.adapters.graphiti.delete(graphitiRefs);
          pending = await this.store.update({
            metadata: { ...pending.metadata, backend_refs: { ...pending.metadata.backend_refs, graphiti: { episode_ids: [], fact_ids: [] } }, updated_at: this.now() },
            body: pending.body
          });
        }
        await this.store.update({
          ...pending,
          metadata: { ...pending.metadata, status: 'archived', operation_state: 'completed', last_backend_error: undefined, updated_at: this.now() }
        });
        await this.audit?.append({ event: 'memory_archived', canonical_id: action.id, status: 'archived' });
        return { status: 'archived', id: action.id };
      } catch (error) {
        const failure = safeFailure(error);
        await this.store.update({
          ...pending,
          metadata: { ...pending.metadata, status: 'active', operation_state: 'failed', last_backend_error: failure, updated_at: this.now() }
        });
        await this.audit?.append({ event: 'memory_archive_failed', canonical_id: action.id, status: failure });
        throw new Error(failure);
      }
    }
    let current = await this.store.update({
      ...record,
      metadata: { ...record.metadata, operation_state: 'pending', last_backend_error: undefined, updated_at: this.now() }
    });
    try {
      const mem0Refs = current.metadata.backend_refs.mem0;
      const graphitiRefs = current.metadata.backend_refs.graphiti;
      const hasGraphitiRefs = graphitiRefs.episode_ids.length > 0 || graphitiRefs.fact_ids.length > 0;
      if (mem0Refs.length > 0 && !this.adapters.mem0?.delete) {
        throw new Error('Mem0 deletion is unavailable; ledger entry was retained.');
      }
      if (hasGraphitiRefs && !this.adapters.graphiti?.delete) {
        throw new Error('Graphiti deletion is unavailable; ledger entry was retained.');
      }
      if (mem0Refs.length > 0) {
        await this.adapters.mem0!.delete!(mem0Refs);
        current = await this.store.update({
          metadata: {
            ...current.metadata,
            updated_at: this.now(),
            backend_refs: { ...current.metadata.backend_refs, mem0: [] }
          },
          body: current.body
        });
      }
      if (hasGraphitiRefs) {
        await this.adapters.graphiti!.delete!(graphitiRefs);
        current = await this.store.update({
          metadata: {
            ...current.metadata,
            updated_at: this.now(),
            backend_refs: { ...current.metadata.backend_refs, graphiti: { episode_ids: [], fact_ids: [] } }
          },
          body: current.body
        });
      }
      await this.store.deleteById(action.id);
      await this.audit?.append({ event: 'memory_deleted', canonical_id: action.id, status: 'deleted' });
      return { status: 'deleted', id: action.id };
    } catch (error) {
      const failure = safeFailure(error);
      await this.store.update({
        ...current,
        metadata: { ...current.metadata, operation_state: 'failed', last_backend_error: failure, updated_at: this.now() }
      });
      await this.audit?.append({ event: 'memory_delete_failed', canonical_id: action.id, status: failure });
      throw new Error(failure);
    }
  }

  async previewReconciliation(): Promise<ReconciliationIssue[]> {
    const issues: ReconciliationIssue[] = [];
    for (const record of await this.store.list({ status: 'active' })) {
      const mem0Refs = record.metadata.backend_refs.mem0;
      const expectsMem0 = record.metadata.memory_type === 'preference' || record.metadata.memory_type === 'profile';
      if (expectsMem0 && this.adapters.mem0 && mem0Refs.length === 0) {
        issues.push({ canonical_id: record.metadata.id, backend: 'mem0', state: 'missing', reason: 'Canonical record is missing its expected Mem0 projection.' });
      } else if (mem0Refs.length > 0 && !this.adapters.mem0?.exists) {
        issues.push({ canonical_id: record.metadata.id, backend: 'mem0', state: 'uncheckable', reason: 'Mem0 references exist but the adapter cannot verify them.' });
      } else if (mem0Refs.length > 0 && this.adapters.mem0?.exists) {
        const existence = await this.adapters.mem0.exists(mem0Refs);
        const missing = mem0Refs.filter((_id, index) => !existence[index]);
        if (missing.length > 0) {
          issues.push({
            canonical_id: record.metadata.id, backend: 'mem0', state: 'missing',
            reason: 'One or more referenced Mem0 IDs are missing.', missing_refs: { memory_ids: missing }
          });
        }
      }

      const graphitiRefs = record.metadata.backend_refs.graphiti;
      const hasGraphitiRefs = graphitiRefs.episode_ids.length > 0 || graphitiRefs.fact_ids.length > 0;
      const expectsGraphiti = ['procedure', 'architecture_decision', 'project_fact', 'entity_relationship', 'bug_root_cause', 'configuration', 'workflow']
        .includes(record.metadata.memory_type);
      if (expectsGraphiti && this.adapters.graphiti && !hasGraphitiRefs) {
        issues.push({ canonical_id: record.metadata.id, backend: 'graphiti', state: 'missing', reason: 'Canonical record is missing its expected Graphiti projection.' });
      } else if (hasGraphitiRefs && !this.adapters.graphiti?.exists) {
        issues.push({ canonical_id: record.metadata.id, backend: 'graphiti', state: 'uncheckable', reason: 'Graphiti references exist but the adapter cannot verify them.' });
      } else if (hasGraphitiRefs && this.adapters.graphiti?.exists) {
        const existence = await this.adapters.graphiti.exists(graphitiRefs);
        const missingEpisodes = graphitiRefs.episode_ids.filter((_id, index) => !existence.episode_ids[index]);
        const missingFacts = graphitiRefs.fact_ids.filter((_id, index) => !existence.fact_ids[index]);
        if (missingEpisodes.length > 0 || missingFacts.length > 0) {
          issues.push({
            canonical_id: record.metadata.id, backend: 'graphiti', state: 'missing',
            reason: 'One or more referenced Graphiti IDs are missing.',
            missing_refs: { episode_ids: missingEpisodes, fact_ids: missingFacts }
          });
        }
      }
      if (new Set(mem0Refs).size !== mem0Refs.length) {
        issues.push({ canonical_id: record.metadata.id, backend: 'mem0', state: 'stale', reason: 'Canonical metadata contains duplicate Mem0 references.' });
      }
    }
    return issues;
  }

  async recordReconciliationReview(rejected: ReconciliationIssue[]): Promise<void> {
    for (const issue of rejected) {
      await this.audit?.append({
        event: 'reconciliation_review_rejected',
        canonical_id: issue.canonical_id,
        backend: issue.backend,
        status: `${issue.state}:review_rejected`
      });
    }
  }

  async applyReconciliation(issues: ReconciliationIssue[], confirmed: boolean): Promise<StoredCanonicalMemoryRecord[]> {
    if (!confirmed) throw new Error('Explicit confirmation is required to repair backend projections.');
    const updated: StoredCanonicalMemoryRecord[] = [];
    for (const issue of issues) {
      if (issue.state === 'uncheckable' || issue.state === 'orphan' || (issue.state === 'stale' && issue.backend === 'graphiti')) {
        throw new Error(`Reconciliation issue ${issue.canonical_id}/${issue.backend} is ${issue.state} and cannot be applied automatically.`);
      }
      const record = await this.store.readById(issue.canonical_id);
      try {
        const metadata = structuredClone(record.metadata);
        if (issue.backend === 'mem0') {
          const missing = new Set(issue.missing_refs?.memory_ids ?? []);
          const retained = metadata.backend_refs.mem0.filter((id) => !missing.has(id));
          if (issue.state === 'stale') {
            metadata.backend_refs.mem0 = [...new Set(retained)];
          } else {
            if (!this.adapters.mem0) throw new Error('Mem0 reconciliation is unavailable; projection was not changed.');
            const result = await this.adapters.mem0.add({ canonical_id: metadata.id, content: record.body, metadata });
            metadata.backend_refs.mem0 = [...new Set([...retained, ...result.ids])];
          }
        }
        if (issue.backend === 'graphiti') {
          if (!this.adapters.graphiti) throw new Error('Graphiti reconciliation is unavailable; projection was not changed.');
          const missingEpisodes = new Set(issue.missing_refs?.episode_ids ?? []);
          const missingFacts = new Set(issue.missing_refs?.fact_ids ?? []);
          const retained = {
            episode_ids: metadata.backend_refs.graphiti.episode_ids.filter((id) => !missingEpisodes.has(id)),
            fact_ids: metadata.backend_refs.graphiti.fact_ids.filter((id) => !missingFacts.has(id))
          };
          const result = await this.adapters.graphiti.add({ canonical_id: metadata.id, content: record.body, metadata });
          metadata.backend_refs.graphiti = {
            episode_ids: [...new Set([...retained.episode_ids, ...result.episode_ids])],
            fact_ids: [...new Set([...retained.fact_ids, ...result.fact_ids])]
          };
        }
        metadata.operation_state = 'completed';
        metadata.last_backend_error = undefined;
        metadata.updated_at = this.now();
        updated.push(await this.store.update({ metadata, body: record.body }));
        await this.audit?.append({
          event: 'reconciliation_applied',
          canonical_id: metadata.id,
          backend: issue.backend,
          status: issue.state
        });
      } catch (error) {
        const failure = safeFailure(error);
        await this.store.update({
          metadata: {
            ...record.metadata,
            operation_state: 'failed',
            last_backend_error: failure,
            updated_at: this.now()
          },
          body: record.body
        });
        await this.audit?.append({
          event: 'reconciliation_failed',
          canonical_id: record.metadata.id,
          backend: issue.backend,
          status: failure
        });
        throw new Error(failure);
      }
    }
    return updated;
  }
}
