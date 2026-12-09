import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, rename, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { CanonicalMemoryIdSchema } from './schema.js';
import { loadWikiTimeDecayPolicySync, type WikiTimeDecayPolicy } from './wiki-policy.js';
import { rankWikiPages, type WikiScoreDetails, type WikiTemporalMode } from './wiki-ranking.js';
import { initializeMemoryWorkspace, type MemoryWorkspace } from './workspace.js';

const KnowledgePageBaseSchema = z.object({
  id: CanonicalMemoryIdSchema,
  kind: z.enum(['source', 'concept', 'entity', 'project', 'procedure', 'decision', 'troubleshooting']),
  title: z.string().min(1).max(500),
  body: z.string().max(1_000_000),
  source_path: z.string().min(1).optional(),
  source_hash: z.string().min(1).optional(),
  ingested_at: z.string().datetime({ offset: true }),
  status: z.enum(['current', 'stale']),
  source_updated_at: z.string().datetime({ offset: true }).optional(),
  source_updated_at_provenance: z.enum(['explicit', 'filesystem_mtime']).optional(),
  last_verified_at: z.string().datetime({ offset: true }).optional(),
  review_after: z.string().datetime({ offset: true }).optional(),
  valid_from: z.string().datetime({ offset: true }).optional(),
  valid_to: z.string().datetime({ offset: true }).optional(),
  superseded_by: z.string().min(1).optional(),
  provenance_level: z.enum(['source_backed', 'authority_backed', 'synthesized', 'unverified']).optional(),
  evidence_refs: z.array(z.string().min(1).max(500)).max(100).optional(),
  review_state: z.enum(['unreviewed', 'approved', 'disputed']).optional(),
  subject_key: z.string().min(1).optional(),
  related_page_ids: z.array(CanonicalMemoryIdSchema).max(200).optional()
}).strict().superRefine((page, context) => {
  if (page.kind === 'source' && !page.source_path) {
    context.addIssue({ code: 'custom', path: ['source_path'], message: 'source_path is required for source pages' });
  }
  if (page.kind === 'source' && !page.source_hash) {
    context.addIssue({ code: 'custom', path: ['source_hash'], message: 'source_hash is required for source pages' });
  }
  const reviewState = page.review_state ?? (page.kind === 'source' ? 'approved' : 'unreviewed');
  if (page.kind !== 'source' && reviewState === 'approved' && (page.evidence_refs?.length ?? 0) === 0) {
    context.addIssue({ code: 'custom', path: ['evidence_refs'], message: 'approved derived pages require evidence references' });
  }
  if (page.kind === 'source' && page.provenance_level && page.provenance_level !== 'source_backed') {
    context.addIssue({ code: 'custom', path: ['provenance_level'], message: 'source pages must be source_backed' });
  }
  if (page.source_updated_at && !page.source_updated_at_provenance) {
    context.addIssue({ code: 'custom', path: ['source_updated_at_provenance'], message: 'provenance is required with source_updated_at' });
  }
  if (page.valid_from && page.valid_to && Date.parse(page.valid_to) < Date.parse(page.valid_from)) {
    context.addIssue({ code: 'custom', path: ['valid_to'], message: 'valid_to must not precede valid_from' });
  }
  if (page.related_page_ids && new Set(page.related_page_ids).size !== page.related_page_ids.length) {
    context.addIssue({ code: 'custom', path: ['related_page_ids'], message: 'Related page IDs must be unique' });
  }
});
export const KnowledgePageSchema = KnowledgePageBaseSchema.transform((page) => ({
  ...page,
  last_verified_at: page.last_verified_at ?? page.ingested_at,
  provenance_level: page.provenance_level ?? (page.kind === 'source' ? 'source_backed' as const : 'unverified' as const),
  evidence_refs: page.evidence_refs ?? (page.kind === 'source' ? [`source:${page.id}`] : []),
  review_state: page.review_state ?? (page.kind === 'source' ? 'approved' as const : 'unreviewed' as const),
  related_page_ids: page.related_page_ids ?? []
}));

export type KnowledgePage = z.infer<typeof KnowledgePageSchema>;
export type KnowledgePageInput = z.input<typeof KnowledgePageSchema>;
export type StoredKnowledgePage = KnowledgePage & { path: string; durability_warning?: string };
export type KnowledgeSearchResult = StoredKnowledgePage & { score: number; snippet: string; score_details: WikiScoreDetails };
export type WikiScanIssue = { code: 'malformed_page'; path: string; message: string };
export type WikiScanResult = { pages: StoredKnowledgePage[]; issues: WikiScanIssue[]; empty_kinds: KnowledgePage['kind'][] };

const kinds = ['source', 'concept', 'entity', 'project', 'procedure', 'decision', 'troubleshooting'] as const;

function directoryFor(workspace: MemoryWorkspace, kind: KnowledgePage['kind']): string {
  return {
    source: workspace.sources,
    concept: workspace.concepts,
    entity: workspace.entities,
    project: workspace.projects,
    procedure: workspace.procedures,
    decision: workspace.decisions,
    troubleshooting: workspace.troubleshooting
  }[kind];
}

function pathFor(workspace: MemoryWorkspace, kind: KnowledgePage['kind'], id: string): string {
  return join(directoryFor(workspace, kind), `${Buffer.from(id, 'utf8').toString('base64url')}.md`);
}

function serialize(page: KnowledgePage): string {
  const { body, ...metadata } = page;
  return `---\n${stringify(metadata).trimEnd()}\n---\n\n${body}`;
}

function deserialize(content: string, path: string): StoredKnowledgePage {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n\r?\n([\s\S]*)$/.exec(content);
  if (!match || match[1] === undefined || match[2] === undefined) {
    throw new Error(`Invalid knowledge page frontmatter in ${path}.`);
  }
  return { ...KnowledgePageSchema.parse({ ...parse(match[1]), body: match[2] }), path };
}

async function readSecure(path: string): Promise<string> {
  const metadata = await lstat(path);
  if (metadata.isSymbolicLink() || !metadata.isFile()) throw new Error(`Knowledge page must be a regular file: ${path}`);
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try { return await handle.readFile('utf8'); } finally { await handle.close(); }
}

export class KnowledgeWikiStore {
  private readonly policy: WikiTimeDecayPolicy;
  constructor(private readonly workspace: MemoryWorkspace, policy?: WikiTimeDecayPolicy) {
    this.policy = policy ?? loadWikiTimeDecayPolicySync();
  }

  async write(input: KnowledgePageInput): Promise<StoredKnowledgePage> {
    const page = KnowledgePageSchema.parse(input);
    await initializeMemoryWorkspace(this.workspace);
    const directory = directoryFor(this.workspace, page.kind);
    const path = pathFor(this.workspace, page.kind, page.id);
    const temporaryPath = join(directory, `.page.${randomUUID()}.tmp`);
    const handle = await open(temporaryPath, 'wx', 0o600);
    try {
      await handle.writeFile(serialize(page), 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    let published = false;
    let durabilityWarning: string | undefined;
    try {
      await rename(temporaryPath, path);
      published = true;
      const directoryHandle = await open(directory, 'r');
      try { await directoryHandle.sync(); }
      catch (error) { durabilityWarning = error instanceof Error ? error.message.slice(0, 240) : 'Directory sync failed.'; }
      finally { await directoryHandle.close(); }
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      if (published) return { ...page, path, durability_warning: error instanceof Error ? error.message.slice(0, 240) : 'Directory sync failed.' };
      throw error;
    }
    return { ...page, path, ...(durabilityWarning ? { durability_warning: durabilityWarning } : {}) };
  }

  async read(id: string): Promise<StoredKnowledgePage | undefined> {
    const pages = await this.list();
    return pages.find((page) => page.id === id);
  }

  async list(): Promise<StoredKnowledgePage[]> {
    const scan = await this.scan();
    if (scan.issues[0]) throw new Error(scan.issues[0].message);
    return scan.pages;
  }

  async scan(): Promise<WikiScanResult> {
    await initializeMemoryWorkspace(this.workspace);
    const pages: StoredKnowledgePage[] = [];
    const issues: WikiScanIssue[] = [];
    const emptyKinds: KnowledgePage['kind'][] = [];
    for (const kind of kinds) {
      const directory = directoryFor(this.workspace, kind);
      const entries = (await readdir(directory, { withFileTypes: true }))
        .filter((entry) => entry.name.endsWith('.md'))
        .sort((left, right) => left.name.localeCompare(right.name));
      if (entries.length === 0) emptyKinds.push(kind);
      for (const entry of entries) {
        const path = join(directory, entry.name);
        try {
          const page = deserialize(await readSecure(path), path);
          if (page.kind !== kind || basename(pathFor(this.workspace, page.kind, page.id)) !== entry.name) {
            throw new Error(`Noncanonical knowledge page path for ${page.id}: ${path}`);
          }
          pages.push(page);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          issues.push({ code: 'malformed_page', path, message: detail.slice(0, 240) });
        }
      }
    }
    return {
      pages: pages.sort((left, right) => left.id.localeCompare(right.id)),
      issues: issues.sort((left, right) => left.path.localeCompare(right.path)),
      empty_kinds: emptyKinds
    };
  }

  async search(query: string, options: { limit?: number; temporal_mode?: WikiTemporalMode; now?: Date } = {}): Promise<KnowledgeSearchResult[]> {
    const scored = rankWikiPages(await this.list(), query, options.now ?? new Date(), this.policy, options.temporal_mode ?? 'current');
    return scored.slice(0, Math.max(0, options.limit ?? 5)).map(({ page, score, score_details }) => ({
      ...page,
      score,
      score_details,
      snippet: page.body.slice(0, 240).replace(/\s+/g, ' ').trim()
    }));
  }
}
