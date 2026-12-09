#!/usr/bin/env node
import { stdin } from 'node:process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCliCommand, runInteractiveCli } from './cli.js';
import { dispatchHippoMode } from './entrypoint.js';
import { runStdioServer } from './server.js';
import { runLinuxSetupCli } from './setup-linux.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  await dispatchHippoMode(args, {
    stdinIsTTY: stdin.isTTY === true,
    runSetup: (setupArgs) => runLinuxSetupCli(setupArgs, projectRoot),
    runCliCommand,
    runInteractiveCli,
    runStdioServer
  });
}

main().catch((error: unknown) => {
  process.stderr.write(`Hippo V2 failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
