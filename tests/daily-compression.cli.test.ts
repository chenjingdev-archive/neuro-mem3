import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { getRuntimePaths } from '../src/core/paths.js';
import type { RuntimeState, TickEvent } from '../src/core/types.js';
import { appendDialogueMessage } from '../src/storage/dialogue-store.js';
import { appendEvent } from '../src/storage/event-log.js';
import { loadState, saveState } from '../src/storage/state-store.js';

const repoRoot = path.resolve(import.meta.dirname, '..');

async function createTempRoot(): Promise<string> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-daily-compression-cli-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');
  return rootDir;
}

function createState(overrides: Partial<RuntimeState> = {}): RuntimeState {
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

function createEvent(): TickEvent {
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

async function seedSession(rootDir: string, sessionId: string): Promise<void> {
  const paths = getRuntimePaths(sessionId, { rootDir });
  await saveState(paths, createState());
  await appendEvent(paths, createEvent());
  await appendDialogueMessage(paths, {
    role: 'user',
    content: 'visible turn for CLI compression proof',
    createdAt: '2026-03-28T00:59:00.000Z',
  });
}

function runCli(rootDir: string, args: string[], envOverrides: Record<string, string> = {}) {
  return spawnSync('pnpm', ['exec', 'tsx', 'src/cli.ts', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      NEURO_MEM_ROOT_DIR: rootDir,
      NEURO_MEM_NOW: '2026-03-28T01:00:00.000Z',
      TZ: 'Asia/Seoul',
      ...envOverrides,
    },
  });
}

function parseJson(stdout: string) {
  return JSON.parse(stdout);
}

test('compress CLI rejects malformed session IDs', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const result = runCli(rootDir, ['compress', '--session', '../escape']);
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /sessionId|session path/i);
});

test('compress CLI returns a bounded no-event skip result for an empty session', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const result = runCli(rootDir, ['compress', '--session', 'alpha']);
  assert.equal(result.status, 0);

  const parsed = parseJson(result.stdout);
  assert.deepEqual(Object.keys(parsed).sort(), [
    'dialogueCount',
    'digestPath',
    'lastCompressedAt',
    'localDay',
    'sessionId',
    'skippedReason',
    'sourceEventCount',
    'written',
  ]);
  assert.equal(parsed.sessionId, 'alpha');
  assert.equal(parsed.written, false);
  assert.equal(parsed.skippedReason, 'no-events');
  assert.equal(parsed.digestPath, null);
});

test('compress CLI writes one digest and records the digest path in session state', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));
  await seedSession(rootDir, 'alpha');

  const result = runCli(rootDir, ['compress', '--session', 'alpha']);
  assert.equal(result.status, 0);

  const parsed = parseJson(result.stdout);
  const paths = getRuntimePaths('alpha', { rootDir });
  const state = await loadState(paths);
  const digestText = await readFile(path.join(rootDir, parsed.digestPath), 'utf8');

  assert.equal(parsed.written, true);
  assert.equal(parsed.skippedReason, null);
  assert.ok(parsed.digestPath.startsWith('data/sessions/alpha/memories/daily/'));
  assert.equal(state.dailyCompression?.lastDigestRelativePath, parsed.digestPath);
  assert.ok(digestText.includes('# Daily compression — 2026-03-28'));
  await access(path.join(rootDir, parsed.digestPath));
});

test('compress CLI skips a repeated same-local-day run for the same session', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));
  await seedSession(rootDir, 'alpha');

  const first = runCli(rootDir, ['compress', '--session', 'alpha']);
  assert.equal(first.status, 0);
  const second = runCli(rootDir, ['compress', '--session', 'alpha']);
  assert.equal(second.status, 0);

  const firstParsed = parseJson(first.stdout);
  const secondParsed = parseJson(second.stdout);
  assert.equal(secondParsed.written, false);
  assert.equal(secondParsed.skippedReason, 'already-compressed');
  assert.equal(secondParsed.digestPath, firstParsed.digestPath);
});
