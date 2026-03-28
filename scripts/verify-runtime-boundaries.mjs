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
      'data/sessions/<sessionId>/external/weather.json',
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
    file: 'README.md',
    label: 'shipped memory-fragment docs',
    tokens: [
      '## Local medium node specification',
      '`memory-fragment`, `workspace-change`, and bounded `question-gen` are now implemented local medium-tier paths.',
      '### `memory-fragment`',
      'pnpm run test -- tests/memory-fragment.sensor.test.ts',
      'node scripts/verify-memory-fragment-runtime.mjs',
      'prefers `null` over low-confidence filler',
    ],
  },
  {
    file: 'README.md',
    label: 'shipped workspace-change docs',
    tokens: [
      '### `workspace-change`',
      'run `pnpm run test -- tests/workspace-change.sensor.test.ts tests/workspace-change.runtime.test.ts`',
      'node scripts/verify-workspace-change-spec.mjs',
      'node scripts/verify-workspace-change-runtime.mjs',
      'ignored `data/sessions/` churn suppression',
    ],
  },
  {
    file: 'README.md',
    label: 'shipped question-gen docs',
    tokens: [
      '### `question-gen`',
      'implemented in-process question builder',
      'buildQuestion()',
      'duplicate `question-gen` entry inside `TickEvent.stimuli[]`',
      'pnpm run test -- tests/question-gen.test.ts tests/session-turn-service.test.ts tests/mcp-session-tools.test.ts',
      'node scripts/verify-question-gen-runtime.mjs',
    ],
  },
  {
    file: 'README.md',
    label: 'shipped weather docs',
    tokens: [
      '## External weather pilot',
      '`weather` is now the first shipped external node.',
      '### `weather`',
      'pnpm neuro weather set --session <sessionId> "<location...>"',
      'pnpm neuro inspect weather --session <sessionId>',
      'data/sessions/<sessionId>/external/weather.json',
      'fresh TTL: 30 minutes',
      'stale-read window: up to 6 hours',
      'failure cooldown: 30 minutes',
      'selfState.externalStimulusDebt',
      'node scripts/verify-weather-service.mjs',
      'node scripts/verify-weather-runtime.mjs',
      'news` and `web search` remain deferred',
    ],
  },
  {
    file: 'README.md',
    label: 'shipped daily compression docs',
    tokens: [
      '## Session-scoped daily compression loop',
      'pnpm neuro compress --session <sessionId>',
      'data/sessions/<sessionId>/memories/daily/YYYY-MM-DD.md',
      'state.dailyCompression',
      'memory-fragment` reuse the current session\'s daily digests',
      'node scripts/verify-daily-compression-service.mjs',
      'node scripts/verify-daily-compression-runtime.mjs',
      'node scripts/verify-daily-compression-spec.mjs',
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
      'resolveRuntimeRootDir',
      'validateSessionId',
      'validateLocalDay',
      'sessionsDir',
      'sessionDir',
      'state.json',
      'events.jsonl',
      'dialogue.jsonl',
      'wordsFile',
      'memoriesDir',
      'sessionMemoriesDir',
      'sessionDailyMemoriesDir',
      'sessionExternalDir',
      'weatherFile',
      'getSessionDailyDigestFile',
    ],
  },
  {
    file: 'src/core/types.ts',
    label: 'session turn and bounded packet types',
    tokens: [
      'export type SessionId',
      'export type VisibleTurnRole',
      'export type VisibleTurnInput',
      'Promise<SensorResult | null>',
      'export type DailyCompressionState',
      'export type WeatherConfig',
      'export type WeatherSnapshot',
      'export type WeatherCacheMetadata',
      'export type WeatherStoreRecord',
      'export type DailyDigestRecord',
      'export type DailyCompressionResult',
      'dailyCompression?: DailyCompressionState',
      'export type QuestionGenerationInput',
      'export type ReflectionBuildResult',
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
      'export type RunTickOptions',
      'export async function runTickForSession',
      'const context: RuntimeContext',
      'const emittedNodeIds: string[] = [];',
      'const attemptedSensorIds: string[] = [];',
      'function nextExternalStimulusDebt',
      'let emittedExpensiveNode = false;',
      'observeWeather(context)',
      'attemptedSensorIds.push(node.sensor.id);',
      'if (!sensorResult) {',
      'await saveState(paths, updatedState);',
      'await appendEvent(paths, event);',
      'getRuntimePaths(sessionId)',
    ],
  },
  {
    file: 'src/nodes/registry.ts',
    label: 'registered medium/external-node tokens',
    tokens: [
      'workspaceChangeSensor',
      "id: 'workspace-change'",
      '작업공간 변화 감지:',
      'memoryFragmentSensor',
      "id: 'memory-fragment'",
      '기억의 파편:',
      'weatherSensor',
      "id: 'weather'",
      '날씨 감지:',
    ],
  },
  {
    file: 'src/reflection/reflect.ts',
    label: 'bounded question-generation seam tokens',
    tokens: [
      'const MAX_QUESTION_LENGTH = 90;',
      'function chooseQuestionTarget',
      'function shouldAskLoopHealthQuestion',
      'export function normalizeQuestionCandidate',
      'export function buildQuestion',
      'export function buildReflectionDraft',
      'return normalizeQuestionCandidate(buildQuestionCandidate(target, input));',
    ],
  },
  {
    file: 'src/core/daily-compression.ts',
    label: 'daily compression service seam tokens',
    tokens: [
      'const MAX_DIGEST_LENGTH = 700;',
      'export function buildDailyCompressionDigest',
      'runDailyCompressionForSession',
      'skippedReason: \'already-compressed\'',
      'skippedReason: \'no-events\'',
      'writeDailyDigest',
      'dailyCompression: nextDailyCompressionState',
      'export async function runDailyCompression',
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
      "command('compress')",
      "command('weather')",
      "command('turn')",
      "command('inspect')",
      'configureWeatherLocation',
      'loadWeatherRecord',
      '-s, --session <sessionId>',
      'DEFAULT_SESSION_ID',
      'resolveNowOverride',
      'NEURO_MEM_NOW',
      'runDailyCompression',
      'runSessionTurn',
      "inspect.command('weather')",
      'runTick(options.session',
      'loadState(getRuntimePaths(options.session))',
      'readRecentEvents(getRuntimePaths(options.session)',
    ],
  },
  {
    file: 'src/storage/state-store.ts',
    label: 'state store session path usage',
    tokens: [
      'dailyCompression',
      'paths.stateFile',
      'ensureParentDirectory(paths.stateFile)',
      'writeFile(paths.stateFile',
    ],
  },
  {
    file: 'src/storage/event-log.ts',
    label: 'event log session path usage',
    tokens: ['paths.eventsFile', 'ensureParentDirectory(paths.eventsFile)', 'appendFile(paths.eventsFile', 'readAllEvents'],
  },
  {
    file: 'src/storage/daily-memory-store.ts',
    label: 'daily-memory store tokens',
    tokens: ['writeDailyDigest', 'readDailyDigest', 'listDailyDigests', 'getSessionDailyDigestFile', 'sessionDailyMemoriesDir'],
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
    file: 'tests/daily-compression.cli.test.ts',
    label: 'daily compression CLI tests',
    tokens: [
      'compress CLI rejects malformed session IDs',
      'compress CLI returns a bounded no-event skip result for an empty session',
      'compress CLI writes one digest and records the digest path in session state',
      'compress CLI skips a repeated same-local-day run for the same session',
    ],
  },
  {
    file: 'tests/daily-compression.integration.test.ts',
    label: 'daily compression integration tests',
    tokens: [
      'daily compression output can later surface through memory-fragment for the same session',
      "memory-fragment does not read another session\\'s daily digest",
    ],
  },
  {
    file: 'tests/weather-store.test.ts',
    label: 'weather store tests',
    tokens: [
      'session weather paths stay isolated per session',
      "weather store persists one session\\'s config, snapshot, and failure metadata without leaking to another session",
      'weather store can persist failure metadata without a snapshot',
    ],
  },
  {
    file: 'tests/weather.service.test.ts',
    label: 'weather service tests',
    tokens: [
      'resolveWeatherLocation normalizes the first Open-Meteo geocoding hit into config shape',
      'readWeather performs a live fetch, persists a bounded snapshot, and resets cooldown state on success',
      'readWeather falls back to a stale snapshot after a fetch failure and records failure metadata',
      'readWeather respects cooldown metadata and skips network fetches when no usable stale snapshot exists',
    ],
  },
  {
    file: 'tests/weather.cli.test.ts',
    label: 'weather CLI tests',
    tokens: [
      'weather set CLI rejects malformed session IDs',
      'weather set stores one session config and inspect weather returns the same persisted record',
      'inspect weather stays read-only for an unconfigured session',
    ],
  },
  {
    file: 'tests/weather.runtime.test.ts',
    label: 'weather runtime tests',
    tokens: [
      'runTickForSession can emit one bounded weather stimulus for a configured session and reset external debt',
      'runTickForSession skips weather cleanly for an unconfigured session without recording a weather sensor run',
      'runTickForSession reuses one stale weather snapshot after a failed fetch and then respects retry cooldown without a new network call',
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
await expectPathPresent('src/sensors/memory-fragment.sensor.ts', 'memory-fragment sensor should exist once the first medium-tier runtime path ships.');
await expectPathPresent('src/sensors/workspace-change.sensor.ts', 'workspace-change sensor should exist once the second medium-tier runtime path ships.');
await expectPathPresent('src/sensors/weather.sensor.ts', 'weather sensor should exist once the first external runtime path ships.');
await expectPathPresent('scripts/verify-memory-fragment-runtime.mjs', 'memory-fragment runtime verifier should exist once the first medium-tier runtime path ships.');
await expectPathPresent('scripts/verify-workspace-change-runtime.mjs', 'workspace-change runtime verifier should exist once the second medium-tier runtime path ships.');
await expectPathPresent('scripts/verify-weather-spec.mjs', 'weather spec verifier should exist once the external weather docs ship.');
await expectPathPresent('scripts/verify-weather-service.mjs', 'weather service verifier should exist once the external weather service ships.');
await expectPathPresent('scripts/verify-weather-runtime.mjs', 'weather runtime verifier should exist once the external weather node ships.');
await expectPathPresent('scripts/verify-question-gen-runtime.mjs', 'question-gen runtime verifier should exist once the bounded question-generation slice ships.');
await expectPathPresent('scripts/verify-daily-compression-service.mjs', 'daily-compression service verifier should exist once session-scoped retention ships.');
await expectPathPresent('scripts/verify-daily-compression-runtime.mjs', 'daily-compression runtime verifier should exist once compress→retain→retrieve ships.');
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
