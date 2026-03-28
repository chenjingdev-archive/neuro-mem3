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

async function expectPathPresent(relativePath, label) {
  try {
    await access(new URL(`../${relativePath}`, import.meta.url));
  } catch {
    throw new Error(`${relativePath} is missing: ${label}`);
  }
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
      'Codex and Claude Code stay thin hosts over this existing `prepare` / `commit` / `inspect` seam; do not add frontend-specific runtime branches, tools, or storage paths.',
      '`prepare` reads the latest bounded session packet without mutating runtime files.',
      '`commit` validates one visible `user` or `assistant` turn, persists the dialogue + tick update for that session, and returns the latest bounded `ContextPacket`.',
      '`inspect` reads persisted `state` or bounded recent `events` for one session without mutation. MCP clients should call `inspect` instead of reading `data/sessions/<sessionId>/...` directly.',
      '`pnpm neuro inspect state --session <sessionId>` and `pnpm neuro inspect events --session <sessionId> -n 1` as the parity and drift-debug surface',
      'node scripts/verify-mcp-session-tools.mjs',
    ],
  },
  {
    file: 'README.md',
    label: 'host setup docs',
    tokens: [
      '### Host setup for Codex and Claude Code',
      '`AGENTS.md`',
      '`CLAUDE.md`',
      '#### Codex global config',
      '#### Claude Code project config',
      '#### Troubleshooting and parity',
      'node scripts/verify-frontend-setup.mjs',
      'node scripts/verify-codex-visible-flow.mjs',
      'Use the existing MCP server named `neuro`.',
      'Keep one stable `sessionId` per visible multi-turn flow.',
    ],
  },
  {
    file: 'AGENTS.md',
    label: 'Codex host surface tokens',
    tokens: [
      'Use the existing MCP server named `neuro`.',
      'Keep one stable `sessionId` per visible multi-turn flow.',
      'Call `prepare` before any visible turns for that `sessionId`.',
      'Call `commit` for each visible `user` and `assistant` turn on that same `sessionId`.',
      'Reserve `inspect` for debug/parity with explicit `sessionId` plus target (`state` or `events`).',
      '[mcp_servers.neuro]',
      'args = ["/absolute/path/to/neuro-mem/dist/mcp/server.js"]',
      'cwd = "/absolute/path/to/neuro-mem"',
    ],
  },
  {
    file: 'CLAUDE.md',
    label: 'Claude host surface tokens',
    tokens: [
      'Use the existing MCP server named `neuro`.',
      'Keep one stable `sessionId` per visible multi-turn flow.',
      'Call `prepare` before any visible turns for that `sessionId`.',
      'Call `commit` for each visible `user` and `assistant` turn on that same `sessionId`.',
      'Reserve `inspect` for debug/parity with explicit `sessionId` plus target (`state` or `events`).',
      '"mcpServers": {',
      '"command": "node"',
      '"args": ["dist/mcp/server.js"]',
    ],
  },
  {
    file: '.mcp.json',
    label: 'Claude project wrapper tokens',
    tokens: ['"mcpServers"', '"neuro"', '"command": "node"', '"args": ["dist/mcp/server.js"]'],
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
  {
    file: 'scripts/verify-frontend-setup.mjs',
    label: 'host setup drift guard coverage',
    tokens: [
      'sharedProtocolTokens',
      'Keep one stable `sessionId` per visible multi-turn flow.',
      '~/.codex/config.toml',
      'cwd = "/absolute/path/to/neuro-mem"',
      'parseJson',
      'mcpServers',
      'dist/mcp/server.js',
      'state.json',
      'events.jsonl',
      'dialogue.jsonl',
    ],
  },
];

for (const check of checks) {
  await expectContains(check.file, check.label, check.tokens);
}

await expectPathPresent('AGENTS.md', 'Codex host instructions should be repo-owned in S03.');
await expectPathPresent('CLAUDE.md', 'Claude host instructions should be repo-owned in S03.');
await expectPathPresent('.mcp.json', 'Claude project MCP config should be repo-owned in S03.');
await expectPathPresent('scripts/verify-frontend-setup.mjs', 'host setup drift guard should exist in S03.');

await expectAbsent('README.md', 'legacy singleton mutable path docs', [
  'data/state.json',
  'data/events.jsonl',
  'data/dialogue.jsonl',
]);

await expectAbsent('README.md', 'stale S02 host deferral wording', [
  'This slice intentionally stops at the reusable server boundary; host-specific client wiring and visible frontend UAT belong to S03.',
]);

await expectAbsent('src/mcp/server.ts', 'frontend-specific runtime instructions', ['Codex', 'Claude', 'AGENTS.md', 'CLAUDE.md', '.mcp.json']);
await expectAbsent('src/mcp/tools.ts', 'frontend-specific runtime branching', ['Codex', 'Claude', 'AGENTS.md', 'CLAUDE.md', '.mcp.json']);

console.log(
  'Verified session-scoped runtime boundaries plus the S03 host surfaces: README/AGENTS/CLAUDE/.mcp.json are required, frontend setup drift guards exist, and the runtime/tool seams remain neutral.',
);
