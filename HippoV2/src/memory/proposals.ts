import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, open, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { CanonicalMemoryIdSchema, CanonicalMemoryTypeSchema } from './schema.js';
import { initializeMemoryWorkspace, type MemoryWorkspace } from './workspace.js';

const ProposalSchema = z.object({
  id: CanonicalMemoryIdSchema,
  candidate: z.string().min(1),
  created_at: z.string().datetime({ offset: true }),
  scope: z.enum(['global', 'project', 'repo', 'session']).optional(),
  project_id: z.string().min(1).optional(),
  visibility: z.enum(['private', 'project', 'team']).optional(),
  review_state: z.enum(['unreviewed', 'approved', 'rejected']).optional(),
  source_refs: z.array(z.string().min(1)).min(1),
  classification: z.object({
    memory_type: CanonicalMemoryTypeSchema,
    confidence: z.enum(['strong', 'moderate', 'weak']),
    reason: z.string()
  }).strict(),
  policy: z.object({
    decision: z.enum(['store', 'skip', 'ask', 'reject']),
    reasons: z.array(z.string())
  }).strict(),
  duplicate_ids: z.array(z.string()),
  conflict_ids: z.array(z.string()),
  recommended_action: z.enum(['approve', 'reject', 'ask', 'needs_source', 'temporary'])
}).strict();

export type MemoryProposal = z.infer<typeof ProposalSchema>;
export type StoredMemoryProposal = MemoryProposal & { path: string };

function proposalPath(workspace: MemoryWorkspace, id: string): string {
  const validated = CanonicalMemoryIdSchema.parse(id);
  return join(workspace.proposals, `${Buffer.from(validated, 'utf8').toString('base64url')}.md`);
}

function serialize(proposal: MemoryProposal): string {
  const { candidate, ...metadata } = proposal;
  return `---\n${stringify(metadata).trimEnd()}\n---\n\n${candidate}`;
}

function deserialize(content: string, path: string): StoredMemoryProposal {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n\r?\n([\s\S]*)$/.exec(content);
  if (!match || match[1] === undefined || match[2] === undefined) {
    throw new Error(`Invalid memory proposal frontmatter in ${path}.`);
  }
  return { ...ProposalSchema.parse({ ...parse(match[1]), candidate: match[2] }), path };
}

async function readFileSecurely(path: string): Promise<string> {
  const metadata = await lstat(path);
  if (metadata.isSymbolicLink() || !metadata.isFile()) {
    throw new Error(`Proposal path must be a regular file: ${path}`);
  }
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}

export class ProposalStore {
  constructor(private readonly workspace: MemoryWorkspace) {}

  async create(input: MemoryProposal): Promise<StoredMemoryProposal> {
    const proposal = ProposalSchema.parse(input);
    await initializeMemoryWorkspace(this.workspace);
    const path = proposalPath(this.workspace, proposal.id);
    const temporaryPath = join(this.workspace.proposals, `.proposal.${randomUUID()}.tmp`);
    const handle = await open(temporaryPath, 'wx', 0o600);
    try {
      await handle.writeFile(serialize(proposal), 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      try {
        await link(temporaryPath, path);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
          throw new Error(`Memory proposal already exists: ${proposal.id}`);
        }
        throw error;
      }
      const directory = await open(this.workspace.proposals, 'r');
      try {
        await directory.sync();
      } catch (error) {
        await unlink(path).catch(() => undefined);
        await directory.sync().catch(() => undefined);
        throw error;
      } finally {
        await directory.close();
      }
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
    return { ...proposal, path };
  }

  async read(id: string): Promise<StoredMemoryProposal> {
    await initializeMemoryWorkspace(this.workspace);
    const path = proposalPath(this.workspace, id);
    const proposal = deserialize(await readFileSecurely(path), path);
    if (proposal.id !== id) throw new Error(`Memory proposal ID mismatch in ${path}.`);
    return proposal;
  }

  async update(input: MemoryProposal): Promise<StoredMemoryProposal> {
    const proposal = ProposalSchema.parse(input);
    await initializeMemoryWorkspace(this.workspace);
    const path = proposalPath(this.workspace, proposal.id);
    await this.read(proposal.id);
    const temporaryPath = join(this.workspace.proposals, `.proposal.${randomUUID()}.tmp`);
    const handle = await open(temporaryPath, 'wx', 0o600);
    try {
      await handle.writeFile(serialize(proposal), 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(temporaryPath, path);
      const directory = await open(this.workspace.proposals, 'r');
      try { await directory.sync(); } finally { await directory.close(); }
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }
    return { ...proposal, path };
  }

  async list(): Promise<StoredMemoryProposal[]> {
    await initializeMemoryWorkspace(this.workspace);
    const entries = (await readdir(this.workspace.proposals, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .sort((left, right) => left.name.localeCompare(right.name));
    return Promise.all(entries.map(async (entry) => {
      const path = join(this.workspace.proposals, entry.name);
      const proposal = deserialize(await readFileSecurely(path), path);
      if (proposalPath(this.workspace, proposal.id) !== path) {
        throw new Error(`Noncanonical memory proposal path for ${proposal.id}: ${path}`);
      }
      return proposal;
    }));
  }
}
