import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verifyPersistentStorage } from './storage-verify.js';

test('persistent storage verifier validates a disposable filesystem workspace', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'hippo-storage-verify-'));
  try {
    const result = await verifyPersistentStorage(parent);
    assert.equal(result.status, 'passed');
    assert.equal(result.target, parent);
    assert.ok(result.checks.includes('single-writer lock directory rejects a second creator'));
    assert.ok(result.checks.includes('atomic write/rename/directory sync publishes readable content'));
    assert.ok(result.checks.includes('workspace initialization rejects symlinked paths'));
    assert.ok(result.checks.includes('ledger write is private and read-after-write succeeds'));
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
