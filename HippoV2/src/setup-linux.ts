import { randomBytes } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { access, chmod, lstat, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse, type ParseError } from 'jsonc-parser';

export type OpenCodeMcpEntry = {
  type: 'local';
  command: string[];
  cwd: string;
  environment: {
    HIPPO_MEMORY_HOME: string;
    HIPPO_GRAPHITI_MCP_URL: string;
    HIPPO_WIKI_TIME_DECAY_POLICY_PATH: string;
    HIPPO_RECALL_RANKING_POLICY_PATH: string;
  };
  enabled: true;
  timeout: number;
};

type JsonObject = Record<string, unknown>;

type PrepareOptions = {
  projectRoot: string;
  stateHome: string;
  dataHome: string;
  openCodeConfigPath: string;
  graphitiEnvPath: string;
  neo4jPassword: string;
  force?: boolean;
};

export type SetupPaths = {
  projectRoot: string;
  memoryHome: string;
  dataHome: string;
  openCodeConfigPath: string;
  graphitiEnvPath: string;
  composeFile: string;
};

type CheckResult = {
  name: string;
  ok: boolean;
  detail: string;
  required: boolean;
};

const subprocessEnvironmentNames = [
  'PATH', 'HOME', 'LANG', 'LC_ALL',
  'XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'XDG_RUNTIME_DIR',
  'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY',
  'OLLAMA_HOST', 'OPENCODE_CONFIG', 'OPENCODE_CONFIG_DIR'
] as const;

export function setupSubprocessEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(subprocessEnvironmentNames.flatMap((name) => source[name] === undefined ? [] : [[name, source[name]]]));
}

export function summarizeCommandOutput(stdout: string, stderr: string, ok: boolean): string {
  const lines = `${stdout}\n${stderr}`.split('\n').map((line) => line.trim()).filter(Boolean);
  return (ok ? lines[0] : lines.at(-1)) ?? '';
}

export function openCodeReportsHippoConnected(output: string): boolean {
  const plain = output.replace(/\u001b\[[0-9;]*m/gu, '');
  return /\bhippo\s+connected\b/u.test(plain);
}

function object(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined;
}

export function parseOpenCodeConfig(content: string): JsonObject {
  const errors: ParseError[] = [];
  const parsed = parse(content, errors, { allowTrailingComma: true, disallowComments: false }) as unknown;
  if (errors.length > 0 || object(parsed) === undefined) {
    throw new Error('OpenCode configuration must be a valid JSON or JSONC object.');
  }
  return parsed as JsonObject;
}

function equalJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function buildOpenCodeConfig(existing: JsonObject, entry: OpenCodeMcpEntry, force: boolean): JsonObject {
  const existingMcp = object(existing.mcp) ?? {};
  const currentHippo = existingMcp.hippo;
  if (currentHippo !== undefined && !equalJson(currentHippo, entry) && !force) {
    throw new Error('OpenCode config already contains a different mcp.hippo entry; rerun with --force to replace only that entry.');
  }
  return {
    ...existing,
    $schema: typeof existing.$schema === 'string' ? existing.$schema : 'https://opencode.ai/config.json',
    mcp: { ...existingMcp, hippo: entry }
  };
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function rejectSymlink(path: string): Promise<void> {
  try {
    if ((await lstat(path)).isSymbolicLink()) throw new Error(`Refusing to replace symbolic link: ${path}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function privateDirectory(path: string): Promise<void> {
  await rejectSymlink(path);
  await mkdir(path, { recursive: true, mode: 0o700 });
  await chmod(path, 0o700);
}

async function containerDataDirectory(path: string): Promise<void> {
  await rejectSymlink(path);
  if (!(await exists(path))) {
    await privateDirectory(path);
    return;
  }
  const metadata = await stat(path);
  if (!metadata.isDirectory()) throw new Error(`Expected a directory: ${path}`);
  const currentUid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  if (currentUid !== undefined && metadata.uid === currentUid) {
    await chmod(path, 0o700);
  } else if ((metadata.mode & 0o077) !== 0) {
    throw new Error(`Container-owned directory is not private: ${path}`);
  }
}

async function atomicPrivateWrite(path: string, content: string): Promise<void> {
  await rejectSymlink(path);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), `.${process.pid}.${randomBytes(8).toString('hex')}.tmp`);
  try {
    await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
    await chmod(path, 0o600);
  } finally {
    if (await exists(temporary)) await import('node:fs/promises').then(({ unlink }) => unlink(temporary));
  }
}

function envValue(value: string): string {
  if (/^[A-Za-z0-9_./:@-]+$/u.test(value)) return value;
  return JSON.stringify(value);
}

function graphitiEnvironment(dataHome: string, password: string): string {
  if (!/^[A-Za-z0-9_-]{16,128}$/u.test(password)) {
    throw new Error('Generated Neo4j password must be 16-128 URL-safe characters.');
  }
  return [
    '# Generated by HippoV2 Linux setup. Keep this file private.',
    'NEO4J_USER=neo4j',
    `NEO4J_PASSWORD=${password}`,
    `NEO4J_DATA_DIR=${envValue(resolve(dataHome, 'neo4j/data'))}`,
    `NEO4J_LOGS_DIR=${envValue(resolve(dataHome, 'neo4j/logs'))}`,
    'GRAPHITI_MCP_PORT=8000',
    'GRAPHITI_GROUP_ID=main',
    'SEMAPHORE_LIMIT=1',
    'OPENAI_API_KEY=ollama',
    'OPENAI_API_URL=http://host.docker.internal:11434/v1',
    'MODEL_NAME=qwen2.5:7b-instruct',
    'EMBEDDER_MODEL=nomic-embed-text:latest',
    'EMBEDDER_DIMENSIONS=768',
    'EMBEDDER_OPENAI_API_URL=http://host.docker.internal:11434/v1',
    ''
  ].join('\n');
}

function parseEnvironmentFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 1) throw new Error('Graphiti environment contains an invalid assignment.');
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (!/^[A-Z][A-Z0-9_]*$/u.test(key)) throw new Error(`Graphiti environment contains an invalid key: ${key}`);
    if (value.startsWith('"')) {
      try {
        value = JSON.parse(value) as string;
      } catch {
        throw new Error(`Graphiti environment contains an invalid quoted value: ${key}`);
      }
    }
    result[key] = value;
  }
  return result;
}

export function validateGraphitiEnvironment(content: string, dataHome: string): void {
  const environment = parseEnvironmentFile(content);
  const expected: Record<string, string> = {
    NEO4J_USER: 'neo4j',
    NEO4J_DATA_DIR: resolve(dataHome, 'neo4j/data'),
    NEO4J_LOGS_DIR: resolve(dataHome, 'neo4j/logs'),
    GRAPHITI_MCP_PORT: '8000',
    OPENAI_API_URL: 'http://host.docker.internal:11434/v1',
    MODEL_NAME: 'qwen2.5:7b-instruct',
    EMBEDDER_MODEL: 'nomic-embed-text:latest',
    EMBEDDER_DIMENSIONS: '768',
    EMBEDDER_OPENAI_API_URL: 'http://host.docker.internal:11434/v1'
  };
  if (!/^[A-Za-z0-9_-]{16,128}$/u.test(environment.NEO4J_PASSWORD ?? '')) {
    throw new Error('Existing Graphiti environment has an invalid NEO4J_PASSWORD.');
  }
  for (const [key, value] of Object.entries(expected)) {
    if (environment[key] !== value) throw new Error(`Existing Graphiti environment has an incompatible ${key}.`);
  }
}

export async function prepareLinuxOpenCodeSetup(options: PrepareOptions): Promise<SetupPaths> {
  if (process.platform !== 'linux') throw new Error('This setup command currently supports Linux only.');
  const projectRoot = resolve(options.projectRoot);
  const builtEntry = resolve(projectRoot, 'dist/index.js');
  if (!(await exists(builtEntry))) throw new Error(`HippoV2 must be built first; missing ${builtEntry}`);

  const stateHome = resolve(options.stateHome);
  const dataHome = resolve(options.dataHome);
  const memoryHome = resolve(stateHome, 'memory');
  await privateDirectory(stateHome);
  await privateDirectory(memoryHome);
  await privateDirectory(dataHome);
  await containerDataDirectory(resolve(dataHome, 'neo4j/data'));
  await containerDataDirectory(resolve(dataHome, 'neo4j/logs'));

  const openCodeConfigPath = resolve(options.openCodeConfigPath);
  await rejectSymlink(openCodeConfigPath);
  let existing: JsonObject = {};
  if (await exists(openCodeConfigPath)) {
    existing = parseOpenCodeConfig(await readFile(openCodeConfigPath, 'utf8'));
  }
  const entry: OpenCodeMcpEntry = {
    type: 'local',
    command: ['node', builtEntry, 'mcp'],
    cwd: memoryHome,
    environment: {
      HIPPO_MEMORY_HOME: memoryHome,
      HIPPO_GRAPHITI_MCP_URL: 'http://127.0.0.1:8000/mcp',
      HIPPO_WIKI_TIME_DECAY_POLICY_PATH: resolve(projectRoot, 'config/wiki_time_decay_policy.json'),
      HIPPO_RECALL_RANKING_POLICY_PATH: resolve(projectRoot, 'config/recall_ranking_policy.json')
    },
    enabled: true,
    timeout: 30000
  };
  const merged = buildOpenCodeConfig(existing, entry, options.force ?? false);
  await atomicPrivateWrite(openCodeConfigPath, `${JSON.stringify(merged, null, 2)}\n`);

  const graphitiEnvPath = resolve(options.graphitiEnvPath);
  if (!(await exists(graphitiEnvPath))) {
    await atomicPrivateWrite(graphitiEnvPath, graphitiEnvironment(dataHome, options.neo4jPassword));
  } else {
    await rejectSymlink(graphitiEnvPath);
    validateGraphitiEnvironment(await readFile(graphitiEnvPath, 'utf8'), dataHome);
    await chmod(graphitiEnvPath, 0o600);
  }

  return {
    projectRoot,
    memoryHome,
    dataHome,
    openCodeConfigPath,
    graphitiEnvPath,
    composeFile: resolve(projectRoot, 'docker-compose.graphiti.yml')
  };
}

function commandResult(name: string, args: string[], required = true): CheckResult {
  const result = spawnSync(name, args, { encoding: 'utf8', env: setupSubprocessEnvironment(process.env) });
  const ok = result.status === 0;
  const text = summarizeCommandOutput(result.stdout ?? '', result.stderr ?? '', ok);
  return {
    name: [name, ...args].join(' '),
    ok,
    detail: result.error?.message ?? (text || `exit ${result.status ?? 'unknown'}`),
    required
  };
}

export function checkLinuxPrerequisites(): CheckResult[] {
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const checks: CheckResult[] = [
    { name: 'Linux', ok: process.platform === 'linux', detail: process.platform, required: true },
    { name: 'Node.js 22', ok: nodeMajor === 22, detail: process.versions.node, required: true },
    commandResult('npm', ['--version']),
    commandResult('opencode', ['--version']),
    commandResult('docker', ['--version']),
    commandResult('docker', ['compose', 'version']),
    commandResult('docker', ['info']),
    commandResult('ollama', ['--version']),
    commandResult('ollama', ['show', 'qwen2.5:7b-instruct']),
    commandResult('ollama', ['show', 'nomic-embed-text:latest'])
  ];
  return checks;
}

export function setupDefaults(
  projectRoot: string,
  home = homedir(),
  environment: NodeJS.ProcessEnv = process.env,
  pathExists: (path: string) => boolean = existsSync
): Omit<PrepareOptions, 'neo4jPassword'> {
  const xdgPath = (value: string | undefined, fallback: string): string => value && isAbsolute(value) ? value : fallback;
  const configHome = xdgPath(environment.XDG_CONFIG_HOME, join(home, '.config'));
  const stateRoot = xdgPath(environment.XDG_STATE_HOME, join(home, '.local/state'));
  const dataRoot = xdgPath(environment.XDG_DATA_HOME, join(home, '.local/share'));
  const openCodeDirectory = environment.OPENCODE_CONFIG_DIR
    ? resolve(environment.OPENCODE_CONFIG_DIR)
    : join(configHome, 'opencode');
  const jsonConfigExists = pathExists(join(openCodeDirectory, 'opencode.json'));
  const jsoncConfigExists = pathExists(join(openCodeDirectory, 'opencode.jsonc'));
  if (!environment.OPENCODE_CONFIG && jsonConfigExists && jsoncConfigExists) {
    throw new Error(`OpenCode config directory contains both opencode.json and opencode.jsonc: ${openCodeDirectory}`);
  }
  const defaultOpenCodeConfig = jsonConfigExists
    ? join(openCodeDirectory, 'opencode.json')
    : jsoncConfigExists
      ? join(openCodeDirectory, 'opencode.jsonc')
      : join(openCodeDirectory, 'opencode.json');
  return {
    projectRoot,
    stateHome: join(stateRoot, 'hippo-v2'),
    dataHome: join(dataRoot, 'hippo-v2'),
    openCodeConfigPath: environment.OPENCODE_CONFIG ? resolve(environment.OPENCODE_CONFIG) : defaultOpenCodeConfig,
    graphitiEnvPath: join(configHome, 'hippo-v2/graphiti.env')
  };
}

function printChecks(checks: CheckResult[]): void {
  for (const check of checks) process.stdout.write(`${check.ok ? 'PASS' : 'FAIL'}  ${check.name}: ${check.detail}\n`);
}

export async function runLinuxSetupCli(args: string[], projectRoot: string): Promise<void> {
  const [action, ...flags] = args;
  if (action !== 'check' && action !== 'opencode') {
    throw new Error('Usage: hippo setup <check|opencode> [--force] [--no-start]');
  }
  const checks = checkLinuxPrerequisites();
  printChecks(checks);
  if (action === 'check') {
    if (checks.some((check) => check.required && !check.ok)) process.exitCode = 1;
    return;
  }

  const noStart = flags.includes('--no-start');
  const force = flags.includes('--force');
  const required = noStart
    ? checks.filter((check) => ['Linux', 'Node.js 22', 'npm --version', 'opencode --version'].includes(check.name))
    : checks.filter((check) => check.required);
  if (required.some((check) => !check.ok)) {
    throw new Error('Required Linux prerequisites are not ready. Fix the FAIL results above, or use --no-start to prepare without Graphiti.');
  }

  const paths = await prepareLinuxOpenCodeSetup({
    ...setupDefaults(projectRoot),
    neo4jPassword: randomBytes(32).toString('base64url'),
    force
  });
  process.stdout.write(`Prepared OpenCode config: ${paths.openCodeConfigPath}\n`);
  process.stdout.write(`Prepared private Graphiti environment: ${paths.graphitiEnvPath}\n`);

  if (!noStart) {
    const composeArguments = ['compose', '--env-file', paths.graphitiEnvPath, '-f', paths.composeFile];
    const compose = spawnSync('docker', [...composeArguments, 'up', '-d', '--build', '--wait', '--wait-timeout', '300'], {
      cwd: paths.projectRoot,
      env: setupSubprocessEnvironment(process.env),
      encoding: 'utf8',
      stdio: 'inherit'
    });
    if (compose.status !== 0) throw new Error('Graphiti Compose startup failed.');
    const ollama = spawnSync('docker', [...composeArguments, 'exec', '-T', 'graphiti-mcp', 'curl', '-fsS', 'http://host.docker.internal:11434/api/tags'], {
      cwd: paths.projectRoot,
      env: setupSubprocessEnvironment(process.env),
      encoding: 'utf8',
      stdio: 'ignore'
    });
    if (ollama.status !== 0) {
      throw new Error('Graphiti started, but its container cannot reach host Ollama through host.docker.internal:11434.');
    }
    const mcp = spawnSync('opencode', ['mcp', 'list'], {
      cwd: paths.memoryHome,
      env: setupSubprocessEnvironment(process.env),
      encoding: 'utf8'
    });
    process.stdout.write(mcp.stdout ?? '');
    process.stderr.write(mcp.stderr ?? '');
    if (mcp.status !== 0 || !openCodeReportsHippoConnected(`${mcp.stdout ?? ''}\n${mcp.stderr ?? ''}`)) {
      throw new Error('OpenCode could not connect to Hippo MCP.');
    }
  } else {
    process.stdout.write('Skipped Graphiti startup and live OpenCode verification (--no-start).\n');
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  runLinuxSetupCli(process.argv.slice(2), projectRoot).catch((error: unknown) => {
    process.stderr.write(`Hippo Linux setup failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
