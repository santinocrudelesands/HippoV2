import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { ProposalStore } from './proposals.js';
import type { MemoryBackendAdapters } from './runtime.js';
import { MarkdownMemoryStore } from './store.js';
import { KnowledgeWikiStore } from './wiki.js';
import { initializeMemoryWorkspace, type MemoryWorkspace } from './workspace.js';

type BackendHealth = {
  status: 'not_configured' | 'reachable' | 'unreachable' | 'unchecked';
  configured: boolean;
  next_action?: string;
};

export type MemoryHealth = {
  ready: boolean;
  workspace: { ready: boolean; writable: boolean; path: string; error?: string };
  wiki: { ready: boolean; count: number; error?: string };
  memories: { valid: boolean; count: number; error?: string };
  proposals: { count: number; error?: string };
  indexes: { status: 'rebuildable'; state: 'ready' | 'degraded'; next_action: string };
  classifier: { status: 'ready' };
  backends: { mem0: BackendHealth; graphiti: BackendHealth };
  next_actions: string[];
};

type HealthOptions = { probeTimeoutMs?: number };

function safeMessage(error: unknown): string {
  const value = error instanceof Error ? error.message : String(error);
  return value.replace(/(?:token|key|secret|password)\s*[=:]\s*\S+/giu, '[redacted]').slice(0, 240);
}

async function backendHealth(
  name: 'mem0' | 'graphiti',
  adapter: MemoryBackendAdapters[typeof name],
  timeoutMs: number
): Promise<BackendHealth> {
  if (!adapter) return { status: 'not_configured', configured: false, next_action: `Configure ${name} only if this projection is required.` };
  if (!adapter.health) return { status: 'unchecked', configured: true, next_action: `${name} adapter has no bounded health API; verify it during reconciliation.` };
  try {
    const result = await Promise.race([
      adapter.health(),
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('health probe timed out')), timeoutMs))
    ]);
    return result.ok
      ? { status: 'reachable', configured: true }
      : { status: 'unreachable', configured: true, next_action: `Retry the ${name} projection or check its endpoint.` };
  } catch {
    return { status: 'unreachable', configured: true, next_action: `Retry the ${name} projection or check its endpoint.` };
  }
}

export async function checkMemoryHealth(
  workspace: MemoryWorkspace,
  adapters: MemoryBackendAdapters,
  options: HealthOptions = {}
): Promise<MemoryHealth> {
  let workspaceError: string | undefined;
  let writable = false;
  try {
    await initializeMemoryWorkspace(workspace);
    await access(workspace.home, constants.R_OK | constants.W_OK);
    writable = true;
  } catch (error) {
    workspaceError = safeMessage(error);
  }

  let memoryCount = 0;
  let memoryError: string | undefined;
  try { memoryCount = (await new MarkdownMemoryStore(workspace).list()).length; }
  catch (error) { memoryError = safeMessage(error); }

  let wikiCount = 0;
  let wikiError: string | undefined;
  try { wikiCount = (await new KnowledgeWikiStore(workspace).list()).length; }
  catch (error) { wikiError = safeMessage(error); }

  let proposalCount = 0;
  let proposalError: string | undefined;
  try { proposalCount = (await new ProposalStore(workspace).list()).length; }
  catch (error) { proposalError = safeMessage(error); }

  const timeout = Math.max(10, options.probeTimeoutMs ?? 750);
  const [mem0, graphiti] = await Promise.all([
    backendHealth('mem0', adapters.mem0, timeout),
    backendHealth('graphiti', adapters.graphiti, timeout)
  ]);
  const nextActions = [
    ...(workspaceError ? ['Repair or reconfigure the canonical workspace path.'] : []),
    ...(memoryError ? ['Review the malformed canonical Markdown record reported by memories.error.'] : []),
    ...(wikiError ? ['Review the malformed wiki record reported by wiki.error.'] : []),
    ...(proposalError ? ['Review the malformed proposal reported by proposals.error.'] : []),
    ...(mem0.next_action ? [mem0.next_action] : []),
    ...(graphiti.next_action ? [graphiti.next_action] : [])
  ];
  const localReady = workspaceError === undefined && writable && memoryError === undefined && wikiError === undefined && proposalError === undefined;
  return {
    ready: localReady,
    workspace: { ready: workspaceError === undefined, writable, path: workspace.home, ...(workspaceError ? { error: workspaceError } : {}) },
    wiki: { ready: wikiError === undefined, count: wikiCount, ...(wikiError ? { error: wikiError } : {}) },
    memories: { valid: memoryError === undefined, count: memoryCount, ...(memoryError ? { error: memoryError } : {}) },
    proposals: { count: proposalCount, ...(proposalError ? { error: proposalError } : {}) },
    indexes: {
      status: 'rebuildable',
      state: memoryError === undefined ? 'ready' : 'degraded',
      next_action: 'Rebuild local indexes from canonical Markdown when configured.'
    },
    classifier: { status: 'ready' },
    backends: { mem0, graphiti },
    next_actions: nextActions
  };
}
