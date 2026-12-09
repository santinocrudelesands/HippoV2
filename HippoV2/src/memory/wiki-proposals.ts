import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, open, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { CanonicalMemoryIdSchema } from './schema.js';
import { initializeMemoryWorkspace, type MemoryWorkspace } from './workspace.js';

const WikiProposalPageSchema = z.object({
  id: CanonicalMemoryIdSchema,
  kind: z.enum(['concept', 'entity', 'project', 'procedure', 'decision', 'troubleshooting']),
  title: z.string().min(1).max(500),
  body: z.string().max(1_000_000),
  provenance_level: z.enum(['authority_backed', 'synthesized', 'unverified']),
  evidence_refs: z.array(z.string().min(1).max(500)).min(1).max(100),
  related_page_ids: z.array(CanonicalMemoryIdSchema).max(200).default([]),
  subject_key: z.string().min(1).optional()
}).strict();

export const WikiPageProposalSchema = z.object({
  id: CanonicalMemoryIdSchema,
  page: WikiProposalPageSchema,
  created_at: z.string().datetime({ offset: true }),
  creator: z.string().min(1),
  review_state: z.enum(['unreviewed', 'approved', 'rejected', 'disputed']),
  review_notes: z.string().max(2_000).optional(),
  reviewed_at: z.string().datetime({ offset: true }).optional()
}).strict();

export type WikiPageProposal = z.infer<typeof WikiPageProposalSchema>;
export type WikiPageProposalInput = z.input<typeof WikiPageProposalSchema>;
export type StoredWikiPageProposal = WikiPageProposal & { path: string; durability_warning?: string };

function proposalPath(workspace: MemoryWorkspace, id: string): string {
  return join(workspace.wikiPageProposals, `${Buffer.from(id, 'utf8').toString('base64url')}.md`);
}

function serialize(input: WikiPageProposal): string {
  const { body, ...pageMetadata } = input.page;
  return `---\n${stringify({ ...input, page: pageMetadata }).trimEnd()}\n---\n\n${body}`;
}

function deserialize(content: string, path: string): StoredWikiPageProposal {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n\r?\n([\s\S]*)$/.exec(content);
  if (!match || match[1] === undefined || match[2] === undefined) throw new Error(`Invalid Wiki proposal frontmatter in ${path}.`);
  const metadata = parse(match[1]) as Record<string, unknown>;
  const page = metadata.page as Record<string, unknown>;
  return { ...WikiPageProposalSchema.parse({ ...metadata, page: { ...page, body: match[2] } }), path };
}

async function readSecure(path: string): Promise<string> {
  const metadata = await lstat(path);
  if (metadata.isSymbolicLink() || !metadata.isFile()) throw new Error(`Wiki proposal must be a regular file: ${path}`);
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try { return await handle.readFile('utf8'); } finally { await handle.close(); }
}

export class WikiPageProposalStore {
  constructor(private readonly workspace: MemoryWorkspace) {}

  async create(input: WikiPageProposalInput): Promise<StoredWikiPageProposal> {
    const proposal = WikiPageProposalSchema.parse(input);
    await initializeMemoryWorkspace(this.workspace);
    const path = proposalPath(this.workspace, proposal.id);
    const temporary = join(this.workspace.wikiPageProposals, `.proposal.${randomUUID()}.tmp`);
    const handle = await open(temporary, 'wx', 0o600);
    try { await handle.writeFile(serialize(proposal), 'utf8'); await handle.sync(); } finally { await handle.close(); }
    let published = false;
    let durabilityWarning: string | undefined;
    try {
      try { await link(temporary, path); }
      catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'EEXIST') throw new Error(`Wiki page proposal already exists: ${proposal.id}`);
        throw error;
      }
      published = true;
      try {
        const directory = await open(this.workspace.wikiPageProposals, 'r');
        try { await directory.sync(); } finally { await directory.close(); }
      } catch (error) {
        durabilityWarning = error instanceof Error ? error.message.slice(0, 240) : 'Directory sync failed.';
      }
    } finally { await unlink(temporary).catch(() => undefined); }
    if (!published) throw new Error(`Wiki page proposal was not published: ${proposal.id}`);
    return { ...proposal, path, ...(durabilityWarning ? { durability_warning: durabilityWarning } : {}) };
  }

  async read(id: string): Promise<StoredWikiPageProposal> {
    await initializeMemoryWorkspace(this.workspace);
    const path = proposalPath(this.workspace, id);
    const proposal = deserialize(await readSecure(path), path);
    if (proposal.id !== id) throw new Error(`Wiki proposal ID mismatch in ${path}.`);
    return proposal;
  }

  async update(input: WikiPageProposalInput): Promise<StoredWikiPageProposal> {
    const proposal = WikiPageProposalSchema.parse(input);
    await this.read(proposal.id);
    const path = proposalPath(this.workspace, proposal.id);
    const temporary = join(this.workspace.wikiPageProposals, `.proposal.${randomUUID()}.tmp`);
    const handle = await open(temporary, 'wx', 0o600);
    try { await handle.writeFile(serialize(proposal), 'utf8'); await handle.sync(); } finally { await handle.close(); }
    let published = false;
    let durabilityWarning: string | undefined;
    try {
      await rename(temporary, path);
      published = true;
      const directory = await open(this.workspace.wikiPageProposals, 'r');
      try { await directory.sync(); }
      catch (error) { durabilityWarning = error instanceof Error ? error.message.slice(0, 240) : 'Directory sync failed.'; }
      finally { await directory.close(); }
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      if (!published) throw error;
      durabilityWarning = error instanceof Error ? error.message.slice(0, 240) : 'Directory sync failed.';
    }
    return { ...proposal, path, ...(durabilityWarning ? { durability_warning: durabilityWarning } : {}) };
  }

  async list(): Promise<StoredWikiPageProposal[]> {
    await initializeMemoryWorkspace(this.workspace);
    const entries = (await readdir(this.workspace.wikiPageProposals, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md')).sort((left, right) => left.name.localeCompare(right.name));
    return Promise.all(entries.map(async (entry) => {
      const path = join(this.workspace.wikiPageProposals, entry.name);
      const proposal = deserialize(await readSecure(path), path);
      if (proposalPath(this.workspace, proposal.id) !== path) throw new Error(`Noncanonical Wiki proposal path: ${path}`);
      return proposal;
    }));
  }
}
