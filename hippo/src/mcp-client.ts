import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';

export async function callMcpTool(url: string, name: string, args: Record<string, unknown>, headers?: Record<string, string>, signal?: AbortSignal) {
  const client = new Client({ name: 'hippo-downstream', version: '0.1.0' });
  const requestInit: RequestInit = { ...(headers ? { headers } : {}), ...(signal ? { signal } : {}) };
  const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit });
  await client.connect(transport);
  try { return await client.request({ method: 'tools/call', params: { name, arguments: args } }, CallToolResultSchema); }
  finally { await transport.close(); }
}

export function contentText(result: unknown): string {
  const r = result as { content?: Array<{ type?: string; text?: string }> };
  return r.content?.map((c) => c.text ?? '').filter(Boolean).join('\n') ?? JSON.stringify(result);
}
