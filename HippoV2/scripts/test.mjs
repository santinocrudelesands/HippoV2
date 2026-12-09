import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Workspace checks reject symlink ancestors. macOS provides /var (a symlink)
// in TMPDIR; give the tests a private directory under its physical path.
const temp = mkdtempSync(join(realpathSync(tmpdir()), 'hippo-tests-'));
try {
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', 'src/**/*.test.ts'], {
    stdio: 'inherit', env: { ...process.env, TMPDIR: temp, TMP: temp, TEMP: temp }
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
