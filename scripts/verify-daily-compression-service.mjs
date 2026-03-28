import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const builtDailyCompressionEntrypoint = path.join(repoRoot, 'dist', 'core', 'daily-compression.js');
const builtPathsEntrypoint = path.join(repoRoot, 'dist', 'core', 'paths.js');
const builtStateStoreEntrypoint = path.join(repoRoot, 'dist', 'storage', 'state-store.js');
const builtEventLogEntrypoint = path.join(repoRoot, 'dist', 'storage', 'event-log.js');
const builtDialogueStoreEntrypoint = path.join(repoRoot, 'dist', 'storage', 'dialogue-store.js');
const builtDailyMemoryStoreEntrypoint = path.join(repoRoot, 'dist', 'storage', 'daily-memory-store.js');

await Promise.all([
  access(builtDailyCompressionEntrypoint),
  access(builtPathsEntrypoint),
  access(builtStateStoreEntrypoint),
  access(builtEventLogEntrypoint),
  access(builtDialogueStoreEntrypoint),
  access(builtDailyMemoryStoreEntrypoint),
]).catch((error) => {
  throw new Error(`Missing built daily-compression entrypoint. Run pnpm run build first. ${error instanceof Error ? error.message : String(error)}`);
});

const { runDailyCompression } = await import(pathToFileURL(builtDailyCompressionEntrypoint).href);
const { getRuntimePaths } = await import(pathToFileURL(builtPathsEntrypoint).href);
const { saveState, loadState } = await import(pathToFileURL(builtStateStoreEntrypoint).href);
const { appendEvent } = await import(pathToFileURL(builtEventLogEntrypoint).href);
const { appendDialogueMessage } = await import(pathToFileURL(builtDialogueStoreEntrypoint).href);
const { readDailyDigest } = await import(pathToFileURL(builtDailyMemoryStoreEntrypoint).href);

function createState(overrides = {}) {
  return {
    lastTickAt: '2026-03-28T00:00:00.000Z',
    tickCount: 1,
    activeTopic: 'sensor-driven context runtime',
    recentNodes: ['memory-fragment'],
    recentSensorRuns: [],
    workspaceSnapshot: {
      changedFiles: [],
      untrackedFiles: [],
      lastObservedAt: null,
    },
    dailyCompression: {
      lastCompressedLocalDay: null,
      lastCompressedAt: null,
      lastDigestRelativePath: null,
    },
    selfState: {
      verbosityTrend: 'stable',
      repetitionLevel: 'low',
      externalStimulusDebt: 'low',
    },
    ...overrides,
  };
}

function createEvent() {
  const state = createState();
  return {
    type: 'tick',
    at: '2026-03-28T01:00:00.000Z',
    chosenNodeIds: ['time', 'recent-dialogue', 'memory-fragment'],
    stimuli: [
      {
        nodeId: 'memory-fragment',
        title: '기억파편',
        sensorId: 'memory-fragment',
        costTier: 'medium',
        rawValue: 'sensor-driven context runtime benefits from one retained fragment.',
        stimulus: '기억의 파편: sensor-driven context runtime benefits from one retained fragment.',
      },
    ],
    reflection: '현재 루프는 retained fragment와 recent dialogue를 함께 비춘다.',
    question: '현재 주제(sensor-driven context runtime)를 다음 루프까지 유지해야 하는가?',
    state,
  };
}

async function createTempRoot() {
  return mkdtemp(path.join(os.tmpdir(), 'neuro-mem-daily-compression-runtime-'));
}

async function seedSession(rootDir, sessionId, stateOverrides = {}) {
  const paths = getRuntimePaths(sessionId, { rootDir });
  await saveState(paths, createState(stateOverrides));
  await appendEvent(paths, createEvent());
  await appendDialogueMessage(paths, {
    role: 'user',
    content: 'visible turn for retained daily compression runtime proof',
    createdAt: '2026-03-28T00:59:00.000Z',
  });
  return paths;
}

const fixtureRoots = [];
let success = false;

try {
  const rootDir = await createTempRoot();
  fixtureRoots.push(rootDir);

  const alphaPaths = await seedSession(rootDir, 'alpha');
  const betaPaths = await seedSession(rootDir, 'beta', { activeTopic: 'beta topic' });

  const alphaFirst = await runDailyCompression('alpha', { rootDir, now: new Date('2026-03-28T01:00:00.000Z') });
  const alphaSecond = await runDailyCompression('alpha', { rootDir, now: new Date('2026-03-28T10:00:00.000Z') });
  const betaFirst = await runDailyCompression('beta', { rootDir, now: new Date('2026-03-28T01:30:00.000Z') });

  const [alphaDigest, betaDigest, alphaState, betaState] = await Promise.all([
    readDailyDigest(alphaPaths, '2026-03-28'),
    readDailyDigest(betaPaths, '2026-03-28'),
    loadState(alphaPaths),
    loadState(betaPaths),
  ]);

  assert.equal(alphaFirst.written, true);
  assert.equal(alphaFirst.skippedReason, null);
  assert.ok(alphaFirst.digestPath?.startsWith('data/sessions/alpha/memories/daily/'));
  assert.equal(alphaSecond.written, false);
  assert.equal(alphaSecond.skippedReason, 'already-compressed');
  assert.equal(alphaSecond.digestPath, alphaFirst.digestPath);

  assert.equal(betaFirst.written, true);
  assert.ok(betaFirst.digestPath?.startsWith('data/sessions/beta/memories/daily/'));
  assert.notEqual(alphaFirst.digestPath, betaFirst.digestPath);

  assert.ok(alphaDigest?.content.includes('# Daily compression — 2026-03-28'));
  assert.ok(alphaDigest?.content.includes('carried question: 현재 주제(sensor-driven context runtime)를 다음 루프까지 유지해야 하는가?'));
  assert.ok((alphaDigest?.content.length ?? 0) <= 701);
  assert.ok(betaDigest?.content.includes('active topic: beta topic'));

  assert.equal(alphaState.dailyCompression?.lastCompressedLocalDay, '2026-03-28');
  assert.equal(betaState.dailyCompression?.lastCompressedLocalDay, '2026-03-28');
  assert.equal(alphaState.dailyCompression?.lastDigestRelativePath, alphaFirst.digestPath);
  assert.equal(betaState.dailyCompression?.lastDigestRelativePath, betaFirst.digestPath);

  success = true;
  console.log('Verified built daily-compression service code writes one bounded per-session digest, skips repeated same-local-day runs, and preserves separate digest paths plus ledger state for alpha and beta sessions.');
} finally {
  if (success) {
    for (const rootDir of fixtureRoots) {
      await rm(rootDir, { recursive: true, force: true });
    }
  } else {
    for (const rootDir of fixtureRoots) {
      console.error(`Preserved failing daily-compression fixtures at ${rootDir}.`);
    }
  }
}
