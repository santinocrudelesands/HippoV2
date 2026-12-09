import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, realpathSync, rmSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectFile = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const cwd = mkdtempSync(join(realpathSync(tmpdir()), 'hippo-wiki-'));
const fixture = 'field-guide.md';

function cli(...args) {
  console.log(`\n> cli ${args.map((arg) => arg.startsWith('{') ? `'${arg}'` : arg).join(' ')}`);
  // Do not load the user's .env, credentials, tracing settings, or memory home.
  const raw = execFileSync(process.execPath, [projectFile('dist/index.js'), 'cli', ...args], {
    cwd, encoding: 'utf8', timeout: 30000,
    env: {
      HOME: cwd, HIPPO_MEMORY_HOME: join(cwd, 'memory'),
      HIPPO_WIKI_TIME_DECAY_POLICY_PATH: projectFile('config/wiki_time_decay_policy.json'),
      HIPPO_RECALL_RANKING_POLICY_PATH: projectFile('config/recall_ranking_policy.json'),
    },
  });
  const result = JSON.parse(raw);
  if (typeof result === 'string') throw new Error(result);
  return result;
}

try {
  copyFileSync(new URL(fixture, import.meta.url), join(cwd, fixture));
  console.log('Local Wiki demo | selected fields from the built CLI');
  const ingest = cli('ingest', fixture);
  assert.equal(ingest.status, 'ingested');
  console.log(`${ingest.status}: ${ingest.page.title} (${ingest.page.kind})`);

  const status = cli('wiki', 'source-status').results.find((row) => row.id === ingest.page.id);
  assert.equal(status?.status, 'current');
  console.log(`source status: ${status.status}`);

  const query = 'cobalt notebook';
  const recall = cli('tool', 'recall', JSON.stringify({ query, include_knowledge: true, include_ledger_fallback: false }));
  const hit = recall.knowledge_context.find((row) => row.id === ingest.page.id);
  assert.ok(hit?.snippet.includes(query), 'Expected the ingested guide in knowledge_context');
  assert.equal(hit.source_hash, ingest.page.source_hash);
  console.log(`knowledge_context: ${hit.title} (${hit.provenance_level})`);
  console.log(hit.snippet);

  const unchanged = cli('ingest', fixture);
  assert.equal(unchanged.status, 'unchanged');
  assert.equal(unchanged.page.source_hash, ingest.page.source_hash);
  console.log(`same source: ${unchanged.status}`);

  appendFileSync(join(cwd, fixture), '\nThe field survey ends at the amber lookout.\n');
  const updated = cli('ingest', fixture);
  assert.equal(updated.status, 'updated');
  assert.equal(updated.page.id, ingest.page.id);
  assert.notEqual(updated.page.source_hash, ingest.page.source_hash);
  console.log(`edited source: ${updated.status}`);

  const changed = cli('tool', 'recall', JSON.stringify({ query: 'amber lookout', include_knowledge: true, include_ledger_fallback: false }));
  const newHit = changed.knowledge_context.find((row) => row.id === ingest.page.id);
  assert.ok(newHit?.snippet.includes('amber lookout'));
  assert.equal(newHit.source_hash, updated.page.source_hash);
  console.log(`updated knowledge: ${newHit.title} (${newHit.provenance_level})`);
  console.log(newHit.snippet);
  const history = cli('wiki', 'changes');
  assert.ok(history, 'Wiki history should be available');
  console.log('wiki changes: available');
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
