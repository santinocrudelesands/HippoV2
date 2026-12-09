import 'dotenv/config';
import express from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpServer } from './server.js';

const port = Number(process.env.HIPPO_PORT ?? 8766);
const app = express();
app.use(express.json({ limit: '1mb' }));

app.post('/mcp', async (req, res) => {
  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => { transport.close(); server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: String(error) }, id: req.body?.id ?? null });
  }
});

app.get('/health', (_req, res) => res.json({ status: 'ok', name: 'hippo' }));
app.get('/healthz', (_req, res) => res.json({ status: 'ok', name: 'hippo' }));
app.get('/mcp', (_req, res) => res.status(405).json({ error: 'Use POST /mcp for Streamable HTTP MCP.' }));

app.listen(port, () => console.error(`hippo listening on http://localhost:${port}/mcp`));
