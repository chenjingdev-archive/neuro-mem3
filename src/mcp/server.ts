import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { SessionToolHandlerOptions } from './tools.js';
import { registerSessionTools } from './tools.js';

const SERVER_INFO = {
  name: 'neuro-mem-session',
  version: '0.1.0',
} as const;

export function getSessionMcpServerOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): SessionToolHandlerOptions {
  const rootDir = env.NEURO_MEM_ROOT_DIR?.trim();
  return rootDir ? { rootDir } : {};
}

export function createSessionMcpServer(options: SessionToolHandlerOptions = {}): McpServer {
  const server = new McpServer(SERVER_INFO, {
    instructions:
      'Use one stable sessionId per visible flow. Call prepare first to read bounded session context, commit each visible user or assistant turn for that same sessionId, and use inspect only with explicit JSON arguments such as {"sessionId":"<same-session>","target":"state"} or {"sessionId":"<same-session>","target":"events","limit":1}. When inspecting events, prefer a small limit such as 1. Only prepare, commit, and inspect are exposed by this server.',
  });

  registerSessionTools(server, options);
  return server;
}

export async function startSessionMcpServer(options: SessionToolHandlerOptions = {}): Promise<McpServer> {
  const server = createSessionMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}

function isExecutedDirectly(): boolean {
  const entrypoint = process.argv[1];
  return Boolean(entrypoint) && import.meta.url === pathToFileURL(entrypoint).href;
}

function writeStartupError(error: unknown): void {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`[neuro-mem-mcp] ${message}\n`);
}

if (isExecutedDirectly()) {
  try {
    await startSessionMcpServer(getSessionMcpServerOptionsFromEnv());
  } catch (error) {
    writeStartupError(error);
    process.exitCode = 1;
  }
}
