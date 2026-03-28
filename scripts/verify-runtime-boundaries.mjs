import { readFile } from 'node:fs/promises';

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
    file: 'src/core/paths.ts',
    label: 'session-aware path ownership tokens',
    tokens: [
      'export const DEFAULT_SESSION_ID',
      'validateSessionId',
      'sessionsDir',
      'sessionDir',
      "state.json",
      "events.jsonl",
      "dialogue.jsonl",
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
];

for (const check of checks) {
  await expectContains(check.file, check.label, check.tokens);
}

await expectAbsent('README.md', 'legacy singleton mutable path docs', [
  'data/state.json',
  'data/events.jsonl',
  'data/dialogue.jsonl',
]);

console.log(
  'Verified session-scoped runtime boundaries across README, core path/type ownership, storage usage, CLI delegation, and live verifier coverage.',
);
