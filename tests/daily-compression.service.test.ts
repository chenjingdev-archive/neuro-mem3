import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runDailyCompression } from '../src/core/daily-compression.js';
import { getRuntimePaths } from '../src/core/paths.js';
import type { RuntimeState, TickEvent } from '../src/core/types.js';
import { appendDialogueMessage } from '../src/storage/dialogue-store.js';
import { writeDailyDigest } from '../src/storage/daily-memory-store.js';
import { appendEvent } from '../src/storage/event-log.js';
import { loadState, saveState } from '../src/storage/state-store.js';

async function createTempRoot(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'neuro-mem-daily-compression-service-'));
}

function createState(overrides: Partial<RuntimeState> = {}): RuntimeState {
  return {
    lastTickAt: '2026-03-28T00:00:00.000Z',
    tickCount: 2,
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

function createEvent(overrides: Partial<TickEvent> = {}): TickEvent {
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
    ...overrides,
  };
}

async function seedSession(rootDir: string, sessionId: string, stateOverrides: Partial<RuntimeState> = {}): Promise<void> {
  const paths = getRuntimePaths(sessionId, { rootDir });
  await saveState(paths, createState(stateOverrides));
  await appendEvent(paths, createEvent());
  await appendDialogueMessage(paths, {
    role: 'user',
    content: 'visible turn for retained daily compression proof',
    createdAt: '2026-03-28T00:59:00.000Z',
  });
}

test('runDailyCompression skips when the session has no events for the local day', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const result = await runDailyCompression('alpha', { rootDir, now: new Date('2026-03-28T10:00:00.000Z') });
  const state = await loadState(getRuntimePaths('alpha', { rootDir }));

  assert.equal(result.written, false);
  assert.equal(result.skippedReason, 'no-events');
  assert.equal(result.digestPath, null);
  assert.equal(state.dailyCompression?.lastCompressedLocalDay, null);
});

test('runDailyCompression writes one bounded digest and records the ledger in session state', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));
  await seedSession(rootDir, 'alpha');

  const result = await runDailyCompression('alpha', { rootDir, now: new Date('2026-03-28T10:00:00.000Z') });
  const paths = getRuntimePaths('alpha', { rootDir });
  const state = await loadState(paths);
  const digestText = await readFile(path.join(rootDir, result.digestPath ?? ''), 'utf8');

  assert.equal(result.written, true);
  assert.equal(result.skippedReason, null);
  assert.equal(result.localDay, '2026-03-28');
  assert.equal(result.sourceEventCount, 1);
  assert.equal(result.dialogueCount, 1);
  assert.ok(result.digestPath?.startsWith('data/sessions/alpha/memories/daily/'));
  assert.ok(digestText.includes('# Daily compression — 2026-03-28'));
  assert.ok(digestText.includes('carried question: 현재 주제(sensor-driven context runtime)를 다음 루프까지 유지해야 하는가?'));
  assert.ok(digestText.length <= 701);
  assert.equal(state.dailyCompression?.lastCompressedLocalDay, '2026-03-28');
  assert.equal(state.dailyCompression?.lastDigestRelativePath, result.digestPath);
  await access(path.join(rootDir, result.digestPath ?? ''));
});

test('runDailyCompression skips a repeated same-day run without rewriting the digest', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));
  await seedSession(rootDir, 'alpha');

  const first = await runDailyCompression('alpha', { rootDir, now: new Date('2026-03-28T01:00:00.000Z') });
  const second = await runDailyCompression('alpha', { rootDir, now: new Date('2026-03-28T10:00:00.000Z') });
  const state = await loadState(getRuntimePaths('alpha', { rootDir }));

  assert.equal(first.written, true);
  assert.equal(second.written, false);
  assert.equal(second.skippedReason, 'already-compressed');
  assert.equal(second.digestPath, first.digestPath);
  assert.equal(state.dailyCompression?.lastCompressedLocalDay, '2026-03-28');
});

test('runDailyCompression keeps digests isolated per session', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));
  await seedSession(rootDir, 'alpha');
  await seedSession(rootDir, 'beta', { activeTopic: 'beta topic' });
  await writeDailyDigest(getRuntimePaths('beta', { rootDir }), '2026-03-27', '# beta older\n');

  const alpha = await runDailyCompression('alpha', { rootDir, now: new Date('2026-03-28T10:00:00.000Z') });
  const beta = await runDailyCompression('beta', { rootDir, now: new Date('2026-03-28T10:01:00.000Z') });

  assert.ok(alpha.digestPath?.startsWith('data/sessions/alpha/'));
  assert.ok(beta.digestPath?.startsWith('data/sessions/beta/'));
  assert.notEqual(alpha.digestPath, beta.digestPath);
});
