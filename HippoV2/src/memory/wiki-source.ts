import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { extname, resolve } from 'node:path';

const supportedExtensions = new Set(['.md', '.markdown', '.txt']);
const secretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\b(?:api[_-]?key|secret|token|password)\s*[:=]\s*[^\s]{16,}/i
];

export type WikiSourceInspection = {
  path: string;
  extension: string;
  size: number;
  source_hash: string;
  source_updated_at: string;
  content?: string;
};

export function isSupportedWikiSourcePath(path: string): boolean {
  return supportedExtensions.has(extname(path).toLocaleLowerCase());
}

export async function inspectWikiSource(
  sourcePath: string,
  options: { includeContent?: boolean; maxBytes?: number } = {}
): Promise<WikiSourceInspection> {
  const path = resolve(sourcePath);
  const extension = extname(path).toLocaleLowerCase();
  if (!supportedExtensions.has(extension)) {
    throw new Error('Only allowlisted text and Markdown sources can be ingested.');
  }
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ELOOP') {
      throw new Error('Ingest source must be a regular file and cannot be a symbolic link.');
    }
    throw error;
  }
  let content: string;
  let metadata;
  try {
    metadata = await handle.stat();
    if (!metadata.isFile()) throw new Error('Ingest source must be a regular file.');
    if (metadata.size > (options.maxBytes ?? 2_000_000)) throw new Error('Ingest source exceeds the configured size limit.');
    content = await handle.readFile('utf8');
    if (Buffer.byteLength(content, 'utf8') > (options.maxBytes ?? 2_000_000)) {
      throw new Error('Ingest source exceeds the configured size limit.');
    }
  } finally {
    await handle.close();
  }
  if (secretPatterns.some((pattern) => pattern.test(content))) {
    throw new Error('Source contains secret-looking content and was rejected.');
  }
  return {
    path,
    extension,
    size: metadata.size,
    source_hash: createHash('sha256').update(content).digest('hex'),
    source_updated_at: metadata.mtime.toISOString(),
    ...(options.includeContent ? { content } : {})
  };
}
