import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { AuditLog, StoredAuditEvent } from './audit.js';
import { initializeMemoryWorkspace, type MemoryWorkspace } from './workspace.js';

export type WikiChangesOptions = {
  since?: string;
  event_types?: StoredAuditEvent['event'][];
  page_id?: string;
  source_id?: string;
  limit?: number;
};

export async function queryWikiChanges(audit: AuditLog, options: WikiChangesOptions = {}) {
  const since = options.since ? Date.parse(options.since) : undefined;
  const inspected = await audit.inspect();
  const events = inspected.events.filter((event) => event.event.startsWith('wiki_'))
    .filter((event) => since === undefined || Date.parse(event.at) >= since)
    .filter((event) => !options.event_types || options.event_types.includes(event.event))
    .filter((event) => options.page_id === undefined || event.page_id === options.page_id)
    .filter((event) => options.source_id === undefined || event.source_id === options.source_id)
    .sort((left, right) => Date.parse(right.at) - Date.parse(left.at) || left.event.localeCompare(right.event));
  const total = events.length;
  const limit = Math.max(0, Math.min(options.limit ?? 100, 1_000));
  const selected = events.slice(0, limit);
  const summary = selected.length === 0 ? 'No matching Wiki changes.' : selected.map((event) =>
    `${event.at} ${event.event} ${event.page_id ?? event.source_id ?? event.proposal_id ?? ''}`.trim()).join('\n');
  return {
    events: selected, total, truncated: total > limit, summary,
    audit_issues: inspected.issues,
    audit_issue_count: inspected.issue_count,
    audit_issues_truncated: inspected.issues_truncated,
    audit_input_truncated: inspected.input_truncated
  };
}

export async function rebuildWikiLog(
  audit: AuditLog,
  workspace: MemoryWorkspace,
  confirmed: boolean
): Promise<{
  markdown: string; event_count: number; rendered_count: number; omitted_count: number; durability_warning?: string;
}> {
  if (!confirmed) throw new Error('Wiki log rebuild requires explicit confirmation.');
  await initializeMemoryWorkspace(workspace);
  const changes = await queryWikiChanges(audit, { limit: 1_000 });
  const lines = [
    '# Hippo Wiki Change Log', '',
    '> Derived projection of wiki/logs/audit.jsonl. Do not edit as authority.', '',
    ...(changes.truncated ? [`> Showing newest ${changes.events.length} of ${changes.total} Wiki events; ${changes.total - changes.events.length} older events omitted.`, ''] : []),
    ...(changes.audit_input_truncated ? ['> Warning: older audit input was omitted by the bounded reader.', ''] : []),
    ...(changes.audit_issue_count > 0 ? [`> Warning: ${changes.audit_issue_count} malformed audit line(s) omitted.`, ''] : []),
    ...(changes.events.length === 0 ? ['_No Wiki lifecycle events._'] : changes.events.map((event) =>
      `- ${event.at} — ${event.event} — ${event.page_id ?? event.source_id ?? event.proposal_id ?? event.status ?? ''}`.trim())),
    ''
  ];
  const markdown = `${lines.join('\n')}\n`;
  const temporary = `${workspace.wikiLog}.${randomUUID()}.tmp`;
  const handle = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0), 0o600);
  try { await handle.writeFile(markdown, 'utf8'); await handle.sync(); } finally { await handle.close(); }
  let published = false;
  let durabilityWarning: string | undefined;
  try {
    await rename(temporary, workspace.wikiLog);
    published = true;
    const directory = await open(dirname(workspace.wikiLog), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    if (!published) throw error;
    durabilityWarning = error instanceof Error ? error.message.slice(0, 240) : 'Directory sync failed.';
  }
  return {
    markdown, event_count: changes.total, rendered_count: changes.events.length,
    omitted_count: changes.total - changes.events.length,
    ...(durabilityWarning ? { durability_warning: durabilityWarning } : {})
  };
}
