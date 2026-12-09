import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import type { AuditLog } from './audit.js';
import { buildWikiCatalog } from './wiki-catalog.js';
import type { KnowledgeWikiStore } from './wiki.js';
import { initializeMemoryWorkspace, type MemoryWorkspace } from './workspace.js';

export type WikiIndexProjection = {
  generated_at: string; markdown: string; audit_warning?: string; durability_warning?: string;
};

const folderForKind = {
  source: 'sources', concept: 'concepts', entity: 'entities', project: 'projects',
  procedure: 'procedures', decision: 'decisions', troubleshooting: 'troubleshooting'
} as const;

export async function previewWikiIndex(
  wiki: KnowledgeWikiStore,
  options: { now?: () => string } = {}
): Promise<WikiIndexProjection> {
  const generatedAt = (options.now ?? (() => new Date().toISOString()))();
  const catalog = await buildWikiCatalog(wiki);
  const lines = [
    '# Hippo Wiki Index',
    '',
    '> Derived projection. Canonical knowledge remains in Wiki pages and configured authorities.',
    '',
    `Generated: ${generatedAt}`,
    '',
    '## Counts',
    '',
    ...Object.entries(catalog.counts).map(([kind, count]) => `- ${kind}: ${count}`),
    `- malformed: ${catalog.malformed_count}`,
    '',
    '## Pages',
    '',
    ...(catalog.pages.length === 0 ? ['_No knowledge pages._'] : catalog.pages.map((page) =>
      `- [${page.title}](${folderForKind[page.kind]}/${basename(page.path)}) — ${page.kind}, ${page.status}, verified ${page.last_verified_at}`)),
    ''
  ];
  return { generated_at: generatedAt, markdown: `${lines.join('\n')}\n` };
}

export async function rebuildWikiIndex(
  wiki: KnowledgeWikiStore,
  workspace: MemoryWorkspace,
  confirmed: boolean,
  options: { now?: () => string; audit?: AuditLog } = {}
): Promise<WikiIndexProjection> {
  if (!confirmed) throw new Error('Wiki index rebuild requires explicit confirmation.');
  await initializeMemoryWorkspace(workspace);
  const projection = await previewWikiIndex(wiki, options);
  const temporary = `${workspace.wikiIndex}.${randomUUID()}.tmp`;
  const handle = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0), 0o600);
  try {
    await handle.writeFile(projection.markdown, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  let published = false;
  let durabilityWarning: string | undefined;
  try {
    await rename(temporary, workspace.wikiIndex);
    published = true;
    const directory = await open(dirname(workspace.wikiIndex), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    if (!published) throw error;
    durabilityWarning = error instanceof Error ? error.message.slice(0, 240) : 'Directory sync failed.';
  }
  const publishedProjection = { ...projection, ...(durabilityWarning ? { durability_warning: durabilityWarning } : {}) };
  try {
    await options.audit?.append({ event: 'wiki_index_rebuilt', status: 'rebuilt' });
    return publishedProjection;
  } catch (error) {
    return { ...publishedProjection, audit_warning: error instanceof Error ? error.message.slice(0, 240) : 'Audit append failed.' };
  }
}
