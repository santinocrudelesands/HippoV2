import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadHippoV2Config } from './memory/adapters.js';
import { acquireMemoryWorkspaceWriterLock, resolveMemoryWorkspace } from './memory/workspace.js';
import { createHippoMcpServer } from './server.js';

type CliSession = {
  client: Client;
  close(): Promise<void>;
};

type ParsedCommand = { name: string; args: string[] };

const jsonOnlyTools = new Set(['review', 'amnesia_preview', 'amnesia_apply', 'reconcile_apply']);

const noArgTools = new Set(['health', 'reconcile_preview']);

const helpText = `Hippo V2 interactive CLI

Commands:
  health                                Check local layers and configured authorities
  remember <content>                    Store a global memory from this CLI
  recall <query>                        Recall memories, with ledger fallback enabled
  ingest <path>                         Ingest a local Markdown/text source into Wiki
  classify <content>                    Preview memory classification and policy
  propose <content>                     Create a review proposal instead of active memory
  wiki lint                             Inspect Wiki structure and source freshness
  wiki source-status [source-id]        Compare ingested sources with files on disk
  wiki index [--rebuild --confirmed]    Preview or rebuild the derived Wiki index
  wiki changes                          Show structured Wiki lifecycle changes
  wiki next                             Prioritize deterministic Wiki maintenance
  tool <name> [json]                    Call any MCP tool with a JSON argument object
  tools                                 List registered MCP tools
  help                                  Show this help
  exit | quit                           Leave the CLI

Examples:
  remember I prefer concise project updates.
  recall concise project updates
  ingest docs/development/cli-quickstart.md
  tool recall {"query":"concise updates","include_ledger_fallback":true}
`;

function parseLine(line: string): ParsedCommand | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  const [name = '', ...args] = trimmed.split(/\s+/u);
  return { name: name.toLowerCase(), args };
}

function rest(args: string[]): string {
  return args.join(' ').trim();
}

function pretty(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function parseJsonObject(text: string): Record<string, unknown> {
  if (!text.trim()) return {};
  const value = JSON.parse(text) as unknown;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected a JSON object.');
  }
  return value as Record<string, unknown>;
}

function wikiCommand(args: string[]): ParsedCommand {
  const [action, ...restArgs] = args;
  switch (action) {
    case 'lint': return { name: 'tool', args: ['wiki_lint', '{}'] };
    case 'source-status': return {
      name: 'tool', args: ['wiki_source_status', JSON.stringify(restArgs[0] ? { source_id: restArgs[0] } : {})]
    };
    case 'index': return restArgs.includes('--rebuild')
      ? { name: 'tool', args: ['wiki_index_rebuild', JSON.stringify({ confirmed: restArgs.includes('--confirmed') })] }
      : { name: 'tool', args: ['wiki_index_preview', '{}'] };
    case 'changes': return { name: 'tool', args: ['wiki_changes', '{}'] };
    case 'next': return { name: 'tool', args: ['wiki_maintenance_next', '{}'] };
    default: throw new Error('Usage: wiki <lint|source-status|index|changes|next>');
  }
}

function toolPayload(result: unknown): unknown {
  const root = result as { content?: Array<{ type: string; text?: string }>; isError?: boolean };
  const text = root.content?.flatMap((item) => item.type === 'text' && item.text ? [item.text] : []).join('\n').trim();
  if (!text) return result;
  try { return JSON.parse(text) as unknown; } catch { return text; }
}

async function createCliSession(): Promise<CliSession> {
  const config = loadHippoV2Config();
  const workspace = resolveMemoryWorkspace({ env: { ...process.env, HIPPO_MEMORY_HOME: config.memoryHome } });
  acquireMemoryWorkspaceWriterLock(workspace);
  const server = createHippoMcpServer({ workspace, config });
  const client = new Client({ name: 'hippo-v2-cli', version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    async close() {
      await client.close();
      await server.close();
    }
  };
}

async function callTool(session: CliSession, name: string, args: Record<string, unknown>): Promise<unknown> {
  const result = await session.client.callTool({ name, arguments: args });
  return toolPayload(result);
}

async function handleCommand(session: CliSession, command: ParsedCommand): Promise<boolean> {
  switch (command.name) {
    case 'exit':
    case 'quit':
      return false;
    case 'help':
      output.write(helpText);
      return true;
    case 'tools': {
      const result = await session.client.listTools();
      output.write(`${result.tools.map((tool) => tool.name).join('\n')}\n`);
      return true;
    }
    case 'health':
      output.write(`${pretty(await callTool(session, 'health', {}))}\n`);
      return true;
    case 'remember': {
      const content = rest(command.args);
      if (!content) throw new Error('Usage: remember <content>');
      output.write(`${pretty(await callTool(session, 'remember', { content, scope: 'global', source_refs: ['cli:interactive'] }))}\n`);
      return true;
    }
    case 'recall': {
      const query = rest(command.args);
      if (!query) throw new Error('Usage: recall <query>');
      output.write(`${pretty(await callTool(session, 'recall', { query, include_knowledge: true, include_ledger_fallback: true }))}\n`);
      return true;
    }
    case 'ingest': {
      const path = rest(command.args);
      if (!path) throw new Error('Usage: ingest <path>');
      output.write(`${pretty(await callTool(session, 'ingest', { path }))}\n`);
      return true;
    }
    case 'classify': {
      const content = rest(command.args);
      if (!content) throw new Error('Usage: classify <content>');
      output.write(`${pretty(await callTool(session, 'classify_memory', { content, scope: 'global', source_refs: ['cli:interactive'] }))}\n`);
      return true;
    }
    case 'propose': {
      const content = rest(command.args);
      if (!content) throw new Error('Usage: propose <content>');
      output.write(`${pretty(await callTool(session, 'propose_memories', { content, scope: 'global', source_refs: ['cli:interactive'] }))}\n`);
      return true;
    }
    case 'wiki':
      return handleCommand(session, wikiCommand(command.args));
    case 'tool': {
      const [toolName, ...jsonParts] = command.args;
      if (!toolName) throw new Error('Usage: tool <name> [json]');
      output.write(`${pretty(await callTool(session, toolName, parseJsonObject(rest(jsonParts))))}\n`);
      return true;
    }
    default:
      throw new Error(`Unknown command: ${command.name}. Type help for commands.`);
  }
}

export function commandFromArgs(args: string[]): ParsedCommand | undefined {
  const [name, ...restArgs] = args;
  if (!name) return undefined;
  if (name === '--help' || name === '-h') return { name: 'help', args: [] };
  if (name === 'mcp') return { name: 'mcp', args: restArgs };
  if (name === 'tool') return { name, args: restArgs };
  if (name === 'wiki') return wikiCommand(restArgs);
  if (noArgTools.has(name)) return { name, args: [] };
  if (jsonOnlyTools.has(name)) return { name: 'tool', args: [name, ...restArgs] };
  return { name, args: restArgs };
}

export async function runInteractiveCli(): Promise<void> {
  const session = await createCliSession();
  const rl = createInterface({ input, output, prompt: 'hippo-v2> ' });
  output.write(helpText);
  rl.prompt();
  try {
    for await (const line of rl) {
      const parsed = parseLine(line);
      if (parsed) {
        try {
          if (!await handleCommand(session, parsed)) break;
        } catch (error) {
          output.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
        }
      }
      rl.prompt();
    }
  } finally {
    rl.close();
    await session.close();
  }
}

export async function runCliCommand(args: string[]): Promise<boolean> {
  const command = commandFromArgs(args);
  if (!command) return false;
  if (command.name === 'mcp') return false;
  const session = await createCliSession();
  try {
    await handleCommand(session, command);
  } finally {
    await session.close();
  }
  return true;
}
