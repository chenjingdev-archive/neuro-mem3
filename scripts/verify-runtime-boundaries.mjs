import { access, readFile } from 'node:fs/promises';

const cache = new Map();

async function read(relativePath) {
  if (!cache.has(relativePath)) {
    cache.set(relativePath, readFile(new URL(`../${relativePath}`, import.meta.url), 'utf8'));
  }

  return cache.get(relativePath);
}

async function expectContains(relativePath, label, tokens) {
  const content = await read(relativePath);

  for (const token of tokens) {
    if (!content.includes(token)) {
      throw new Error(`${relativePath} is missing ${label}: ${token}`);
    }
  }
}

async function expectAbsent(relativePath, label, tokens) {
  const content = await read(relativePath);

  for (const token of tokens) {
    if (content.includes(token)) {
      throw new Error(`${relativePath} still contains ${label}: ${token}`);
    }
  }
}

async function expectPathMissing(relativePath, label) {
  try {
    await access(new URL(`../${relativePath}`, import.meta.url));
  } catch {
    return;
  }

  throw new Error(`${relativePath} unexpectedly exists: ${label}`);
}

const checks = [
  {
    file: 'README.md',
    label: 'session-scoped runtime contract docs',
    tokens: [
      'data/sessions/<sessionId>/state.json',
      'data/sessions/<sessionId>/events.jsonl',
      'data/sessions/<sessionId>/dialogue.jsonl',
      'pnpm neuro turn --session <sessionId> "<content...>"',
      'pnpm neuro inspect state --session <sessionId>',
      'pnpm neuro inspect events --session <sessionId> -n 1',
      'src/core/turn.ts::runSessionTurn()',
      'src/core/loop.ts::runTickForSession()',
      'The packet intentionally excludes full dialogue history, full event history, raw sensor values, and the entire persisted state blob.',
      'node scripts/verify-session-turn-loop.mjs',
    ],
  },
  {
    file: 'README.md',
    label: 'neutral MCP contract docs',
    tokens: [
      '## MCP session server contract',
      '`src/mcp/server.ts` exposes the same session turn services through a frontend-neutral stdio MCP server.',
      '`pnpm run build`',
      '`node dist/mcp/server.js`',
      '`NEURO_MEM_ROOT_DIR=/absolute/path`',
      'This slice intentionally stops at the reusable server boundary; host-specific client wiring and visible frontend UAT belong to S03.',
      '`prepare` reads the latest bounded session packet without mutating runtime files.',
      '`commit` validates one visible `user` or `assistant` turn, persists the dialogue + tick update for that session, and returns the latest bounded `ContextPacket`.',
      '`inspect` reads persisted `state` or bounded recent `events` for one session without mutation. MCP clients should call `inspect` instead of reading `data/sessions/<sessionId>/...` directly.',
      '`pnpm neuro inspect state --session <sessionId>` and `pnpm neuro inspect events --session <sessionId> -n 1` as the parity and drift-debug surface',
      'node scripts/verify-mcp-session-tools.mjs',
    ],
  },
  {
    file: 'src/core/paths.ts',
    label: 'session-aware path ownership tokens',
    tokens: [
      'export const DEFAULT_SESSION_ID',
      'validateSessionId',
      'sessionsDir',
      'sessionDir',
      'state.json',
      'events.jsonl',
      'dialogue.jsonl',
      'wordsFile',
      'memoriesDir',
    ],
  },
  {
    file: 'src/core/types.ts',
    label: 'session turn and bounded packet types',
    tokens: [
      'export type SessionId',
      'export type VisibleTurnRole',
      'export type VisibleTurnInput',
      'export type ContextPacketStimulus',
      'export type ContextPacketSummary',
      'export type ContextPacket',
      'dialogueCount',
      'recentNodeIds',
    ],
  },
  {
    file: 'src/core/loop.ts',
    label: 'session loop seam tokens',
    tokens: [
      'export type RunTickForSessionInput',
      'export async function runTickForSession',
      'const context: RuntimeContext',
      'await saveState(paths, updatedState);',
      'await appendEvent(paths, event);',
      'getRuntimePaths(sessionId)',
    ],
  },
  {
    file: 'src/core/turn.ts',
    label: 'reusable turn-service seam tokens',
    tokens: [
      'export async function runSessionTurn',
      'normalizeVisibleTurn',
      'appendDialogueMessage',
      'loadState(paths)',
      'loadDialogue(paths)',
      'runTickForSession',
      'toContextPacket',
      'validateSessionId',
    ],
  },
  {
    file: 'src/cli.ts',
    label: 'thin CLI delegation tokens',
    tokens: [
      "command('tick')",
      "command('turn')",
      "command('inspect')",
      '-s, --session <sessionId>',
      'DEFAULT_SESSION_ID',
      'runSessionTurn',
      'runTick(options.session)',
      'loadState(getRuntimePaths(options.session))',
      'readRecentEvents(getRuntimePaths(options.session)',
    ],
  },
  {
    file: 'src/storage/state-store.ts',
    label: 'state store session path usage',
    tokens: ['paths.stateFile', 'ensureParentDirectory(paths.stateFile)', 'writeFile(paths.stateFile'],
  },
  {
    file: 'src/storage/event-log.ts',
    label: 'event log session path usage',
    tokens: ['paths.eventsFile', 'ensureParentDirectory(paths.eventsFile)', 'appendFile(paths.eventsFile'],
  },
  {
    file: 'src/storage/dialogue-store.ts',
    label: 'dialogue store session path usage',
    tokens: ['paths.dialogueFile', 'ensureParentDirectory(paths.dialogueFile)', 'appendDialogueMessage'],
  },
  {
    file: 'src/mcp/server.ts',
    label: 'neutral MCP server seam tokens',
    tokens: [
      "name: 'neuro-mem-session'",
      'getSessionMcpServerOptionsFromEnv',
      'NEURO_MEM_ROOT_DIR',
      'createSessionMcpServer',
      'registerSessionTools',
      'StdioServerTransport',
      'Only prepare, commit, and inspect are exposed by this server.',
    ],
  },
  {
    file: 'src/mcp/tools.ts',
    label: 'session MCP tool mapping tokens',
    tokens: [
      'handlePrepareTool',
      'handleCommitTool',
      'handleInspectTool',
      'sessionToolDefinitions',
      'registerSessionTools',
      'createStructuredToolResult',
      'structuredContent',
      'Read the latest bounded session packet without mutating runtime files.',
      'Read persisted state or recent events for one session without mutating runtime files.',
    ],
  },
  {
    file: 'tests/mcp-session-tools.test.ts',
    label: 'session MCP contract tests',
    tokens: [
      'tool definitions expose exactly prepare, commit, and inspect',
      'prepare and inspect stay read-only for a fresh session and return empty context',
      'tool handlers reject malformed inputs without partial writes',
      'commit accepts assistant turns, inspect events stay bounded, and sessions stay isolated',
    ],
  },
  {
    file: 'scripts/verify-session-turn-loop.mjs',
    label: 'live session verifier coverage',
    tokens: [
      'pnpm',
      'tsx',
      'src/cli.ts',
      'assertBoundedPacket',
      'assertNoCrossSessionLeak',
      'verify-session-turn-loop-alpha',
      'verify-session-turn-loop-beta',
      'invalid session',
      'data/sessions',
    ],
  },
  {
    file: 'scripts/verify-mcp-session-tools.mjs',
    label: 'live MCP verifier coverage',
    tokens: [
      "const builtServerEntrypoint = path.join(repoRoot, 'dist', 'mcp', 'server.js');",
      "const expectedToolNames = ['commit', 'inspect', 'prepare'];",
      'cwd: repoRoot',
      'NEURO_MEM_ROOT_DIR: fixtureRoot',
      'prepare fresh session',
      'commit alpha assistant turn',
      'assertNoCrossSessionLeak',
      'Preserved failing MCP fixtures',
    ],
  },
];

for (const check of checks) {
  await expectContains(check.file, check.label, check.tokens);
}

await expectAbsent('README.md', 'legacy singleton mutable path docs', [
  'data/state.json',
  'data/events.jsonl',
  'data/dialogue.jsonl',
]);

await expectAbsent('README.md', 'host-specific MCP setup claims', ['.mcp.json', 'Codex', 'Claude']);
await expectPathMissing('.mcp.json', 'host-specific MCP config should remain deferred to S03.');

console.log(
  'Verified session-scoped runtime boundaries plus the neutral MCP server contract across README, core ownership, storage usage, CLI delegation, MCP tool surfaces, and live verifiers.',
);
