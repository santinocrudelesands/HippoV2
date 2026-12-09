import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import YAML from 'yaml';
import {
  buildOpenCodeConfig,
  openCodeReportsHippoConnected,
  parseOpenCodeConfig,
  prepareLinuxOpenCodeSetup,
  setupDefaults,
  setupSubprocessEnvironment,
  summarizeCommandOutput,
  validateGraphitiEnvironment,
  type OpenCodeMcpEntry
} from './setup-linux.js';
import { dispatchHippoMode } from './entrypoint.js';

const mcpEntry = (projectRoot: string, memoryHome: string): OpenCodeMcpEntry => ({
  type: 'local',
  command: ['node', join(projectRoot, 'dist/index.js'), 'mcp'],
  cwd: memoryHome,
  environment: {
    HIPPO_MEMORY_HOME: memoryHome,
    HIPPO_GRAPHITI_MCP_URL: 'http://127.0.0.1:8000/mcp',
    HIPPO_WIKI_TIME_DECAY_POLICY_PATH: join(projectRoot, 'config/wiki_time_decay_policy.json'),
    HIPPO_RECALL_RANKING_POLICY_PATH: join(projectRoot, 'config/recall_ranking_policy.json')
  },
  enabled: true,
  timeout: 30000
});

test('OpenCode config merge preserves unrelated settings and adds a portable built Hippo command', () => {
  const projectRoot = '/opt/hippo-v2';
  const memoryHome = '/home/alice/.local/state/hippo-v2/memory';
  const merged = buildOpenCodeConfig(
    { $schema: 'https://opencode.ai/config.json', theme: 'system', mcp: { docs: { type: 'remote', url: 'https://example.test/mcp' } } },
    mcpEntry(projectRoot, memoryHome),
    false
  );

  assert.equal(merged.theme, 'system');
  assert.deepEqual((merged.mcp as Record<string, unknown>).docs, { type: 'remote', url: 'https://example.test/mcp' });
  assert.deepEqual((merged.mcp as Record<string, unknown>).hippo, mcpEntry(projectRoot, memoryHome));
  assert.doesNotMatch(JSON.stringify(merged), /API_KEY|PASSWORD|TOKEN/u);
});

test('OpenCode config merge refuses to replace a different Hippo entry without force', () => {
  assert.throws(
    () => buildOpenCodeConfig({ mcp: { hippo: { type: 'remote', url: 'https://old.example/mcp' } } }, mcpEntry('/opt/hippo-v2', '/tmp/memory'), false),
    /already contains a different mcp\.hippo entry/u
  );
});

test('OpenCode JSONC parsing accepts comments and trailing commas while preserving values', () => {
  assert.deepEqual(parseOpenCodeConfig('{ // comment\n "theme": "system",\n}'), { theme: 'system' });
  assert.throws(() => parseOpenCodeConfig('{ invalid }'), /valid JSON or JSONC/u);
});

test('setup defaults honor custom OpenCode paths and ignore relative XDG homes', () => {
  const custom = setupDefaults('/opt/hippo-v2', '/home/alice', {
    XDG_CONFIG_HOME: 'relative-config', XDG_STATE_HOME: 'relative-state', XDG_DATA_HOME: 'relative-data',
    OPENCODE_CONFIG_DIR: '/srv/opencode'
  }, () => false);
  assert.equal(custom.openCodeConfigPath, '/srv/opencode/opencode.json');
  assert.equal(custom.stateHome, '/home/alice/.local/state/hippo-v2');
  assert.equal(custom.dataHome, '/home/alice/.local/share/hippo-v2');
  assert.equal(setupDefaults('/opt/hippo-v2', '/home/alice', { OPENCODE_CONFIG: '/tmp/custom.jsonc' }, () => false).openCodeConfigPath, '/tmp/custom.jsonc');
  assert.match(setupDefaults('/opt/hippo-v2', '/home/alice', {}, (path) => path.endsWith('.jsonc')).openCodeConfigPath, /opencode\.jsonc$/u);
  assert.throws(() => setupDefaults('/opt/hippo-v2', '/home/alice', {}, () => true), /both opencode\.json and opencode\.jsonc/u);
});

test('setup subprocesses receive operational variables but not inherited provider credentials', () => {
  const environment = setupSubprocessEnvironment({
    PATH: '/usr/bin',
    HOME: '/home/alice',
    XDG_CONFIG_HOME: '/home/alice/config',
    DOCKER_HOST: 'unix:///run/user/1000/docker.sock',
    OLLAMA_HOST: '127.0.0.1:11434',
    OPENCODE_CONFIG: '/home/alice/opencode.jsonc',
    OPENAI_API_KEY: 'must-not-propagate',
    NEO4J_PASSWORD: 'must-not-override-private-env'
  });
  assert.deepEqual(environment, {
    PATH: '/usr/bin',
    HOME: '/home/alice',
    XDG_CONFIG_HOME: '/home/alice/config',
    DOCKER_HOST: 'unix:///run/user/1000/docker.sock',
    OLLAMA_HOST: '127.0.0.1:11434',
    OPENCODE_CONFIG: '/home/alice/opencode.jsonc'
  });
});

test('failed prerequisite checks report the actionable final error line', () => {
  assert.equal(summarizeCommandOutput('Client:\n Version: 29', 'failed to connect to docker daemon', false), 'failed to connect to docker daemon');
  assert.equal(summarizeCommandOutput('1.18.3\n', '', true), '1.18.3');
});

test('OpenCode verification distinguishes a connected Hippo server from a failed one', () => {
  assert.equal(openCodeReportsHippoConnected('●  ✓ hippo \u001b[90mconnected\n'), true);
  assert.equal(openCodeReportsHippoConnected('●  ✗ hippo failed\n'), false);
});

test('Compose gives the deferred Neo4j healthcheck access to its password', async () => {
  const compose = YAML.parse(await readFile(resolve('docker-compose.graphiti.yml'), 'utf8')) as {
    services: Record<string, { environment: Record<string, string>; healthcheck: { test: string[] } }>;
  };
  const neo4j = compose.services.neo4j;
  assert.ok(neo4j);
  assert.equal(neo4j.environment.NEO4J_PASSWORD, undefined);
  const healthCommand = neo4j.healthcheck.test.at(1);
  if (!healthCommand) throw new Error('Missing Neo4j health command.');
  assert.match(healthCommand, /NEO4J_AUTH/u);
});

test('Linux setup creates private state and environment files without embedding a default password', { skip: process.platform !== 'linux' && 'requires the Linux installer' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'hippo-linux-setup-'));
  const projectRoot = join(root, 'checkout');
  const configHome = join(root, 'config');
  const stateHome = join(root, 'state', 'hippo-v2');
  const dataHome = join(root, 'data', 'hippo-v2');
  const openCodeConfigPath = join(configHome, 'opencode', 'opencode.json');
  const graphitiEnvPath = join(configHome, 'hippo-v2', 'graphiti.env');
  await mkdir(join(projectRoot, 'dist'), { recursive: true });
  await writeFile(join(projectRoot, 'dist', 'index.js'), '#!/usr/bin/env node\n');
  await mkdir(join(configHome, 'opencode'), { recursive: true });
  await writeFile(openCodeConfigPath, JSON.stringify({ theme: 'system' }));

  const result = await prepareLinuxOpenCodeSetup({
    projectRoot,
    stateHome,
    dataHome,
    openCodeConfigPath,
    graphitiEnvPath,
    neo4jPassword: 'generated-test-password'
  });

  const config = JSON.parse(await readFile(openCodeConfigPath, 'utf8')) as Record<string, unknown>;
  const env = await readFile(graphitiEnvPath, 'utf8');
  const hippo = (config.mcp as Record<string, OpenCodeMcpEntry>).hippo;
  assert.ok(hippo);
  assert.deepEqual(hippo.command, ['node', resolve(projectRoot, 'dist/index.js'), 'mcp']);
  assert.equal(hippo.cwd, resolve(stateHome, 'memory'));
  assert.equal(hippo.environment.HIPPO_MEMORY_HOME, resolve(stateHome, 'memory'));
  assert.equal(hippo.environment.HIPPO_WIKI_TIME_DECAY_POLICY_PATH, resolve(projectRoot, 'config/wiki_time_decay_policy.json'));
  assert.match(env, /^NEO4J_PASSWORD=generated-test-password$/mu);
  assert.match(env, new RegExp(`^NEO4J_DATA_DIR=${resolve(dataHome, 'neo4j/data')}$`, 'mu'));
  assert.match(env, /^OPENAI_API_URL=http:\/\/host\.docker\.internal:11434\/v1$/mu);
  assert.doesNotMatch(env, /demodemo|changeme/u);
  assert.equal((await stat(stateHome)).mode & 0o777, 0o700);
  assert.equal((await stat(graphitiEnvPath)).mode & 0o777, 0o600);
  assert.equal((await stat(openCodeConfigPath)).mode & 0o777, 0o600);
  assert.equal(result.composeFile, resolve(projectRoot, 'docker-compose.graphiti.yml'));
});

test('Linux setup rejects a symlinked OpenCode configuration file', { skip: process.platform !== 'linux' && 'requires the Linux installer' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'hippo-linux-setup-link-'));
  const projectRoot = join(root, 'checkout');
  const target = join(root, 'target.json');
  const openCodeConfigPath = join(root, 'opencode.json');
  await mkdir(join(projectRoot, 'dist'), { recursive: true });
  await writeFile(join(projectRoot, 'dist', 'index.js'), '#!/usr/bin/env node\n');
  await writeFile(target, '{}');
  await import('node:fs/promises').then(({ symlink }) => symlink(target, openCodeConfigPath));

  await assert.rejects(
    prepareLinuxOpenCodeSetup({
      projectRoot,
      stateHome: join(root, 'state'),
      dataHome: join(root, 'data'),
      openCodeConfigPath,
      graphitiEnvPath: join(root, 'graphiti.env'),
      neo4jPassword: 'generated-test-password'
    }),
    /symbolic link/u
  );
  assert.equal((await lstat(openCodeConfigPath)).isSymbolicLink(), true);
});

test('Linux setup rejects a symlinked private state directory', { skip: process.platform !== 'linux' && 'requires the Linux installer' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'hippo-linux-setup-state-link-'));
  const projectRoot = join(root, 'checkout');
  const stateHome = join(root, 'state');
  await mkdir(join(projectRoot, 'dist'), { recursive: true });
  await writeFile(join(projectRoot, 'dist', 'index.js'), '#!/usr/bin/env node\n');
  await mkdir(join(root, 'outside'));
  await import('node:fs/promises').then(({ symlink }) => symlink(join(root, 'outside'), stateHome));

  await assert.rejects(
    prepareLinuxOpenCodeSetup({
      projectRoot,
      stateHome,
      dataHome: join(root, 'data'),
      openCodeConfigPath: join(root, 'opencode.json'),
      graphitiEnvPath: join(root, 'graphiti.env'),
      neo4jPassword: 'generated-test-password'
    }),
    /symbolic link/u
  );
});

test('force replaces only the OpenCode entry and preserves an existing Neo4j password', { skip: process.platform !== 'linux' && 'requires the Linux installer' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'hippo-linux-setup-force-'));
  const projectRoot = join(root, 'checkout');
  const graphitiEnvPath = join(root, 'graphiti.env');
  await mkdir(join(projectRoot, 'dist'), { recursive: true });
  await writeFile(join(projectRoot, 'dist', 'index.js'), '#!/usr/bin/env node\n');
  const options = {
    projectRoot,
    stateHome: join(root, 'state'),
    dataHome: join(root, 'data'),
    openCodeConfigPath: join(root, 'opencode.json'),
    graphitiEnvPath,
    neo4jPassword: 'existing-private-password'
  };
  await prepareLinuxOpenCodeSetup(options);
  const original = await readFile(graphitiEnvPath, 'utf8');
  await prepareLinuxOpenCodeSetup({ ...options, neo4jPassword: 'replacement-password', force: true });

  assert.equal(await readFile(graphitiEnvPath, 'utf8'), original);
});

test('existing Graphiti environment rejects stale dimensions and mismatched paths', () => {
  const valid = [
    'NEO4J_USER=neo4j', 'NEO4J_PASSWORD=existing-private-password',
    'NEO4J_DATA_DIR=/home/alice/.local/share/hippo-v2/neo4j/data',
    'NEO4J_LOGS_DIR=/home/alice/.local/share/hippo-v2/neo4j/logs',
    'GRAPHITI_MCP_PORT=8000', 'OPENAI_API_URL=http://host.docker.internal:11434/v1',
    'MODEL_NAME=qwen2.5:7b-instruct', 'EMBEDDER_MODEL=nomic-embed-text:latest',
    'EMBEDDER_DIMENSIONS=768', 'EMBEDDER_OPENAI_API_URL=http://host.docker.internal:11434/v1'
  ].join('\n');
  assert.doesNotThrow(() => validateGraphitiEnvironment(valid, '/home/alice/.local/share/hippo-v2'));
  assert.throws(() => validateGraphitiEnvironment(valid.replace('EMBEDDER_DIMENSIONS=768', 'EMBEDDER_DIMENSIONS=1536'), '/home/alice/.local/share/hippo-v2'), /EMBEDDER_DIMENSIONS/u);
  assert.throws(() => validateGraphitiEnvironment(valid, '/different/data'), /NEO4J_DATA_DIR/u);
});

test('entrypoint routes setup before normal CLI or MCP initialization', async () => {
  const calls: string[] = [];
  await dispatchHippoMode(['setup', 'check'], {
    stdinIsTTY: false,
    runSetup: async (args: string[]) => { calls.push(`setup:${args.join(',')}`); },
    runCliCommand: async () => { calls.push('cli'); return false; },
    runInteractiveCli: async () => { calls.push('interactive'); },
    runStdioServer: async () => { calls.push('mcp'); }
  });
  assert.deepEqual(calls, ['setup:check']);
});
