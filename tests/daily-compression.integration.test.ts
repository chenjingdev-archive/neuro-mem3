import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runDailyCompression } from '../src/core/daily-compression.js';
import { runTickForSession } from '../src/core/loop.js';
import { getRuntimePaths } from '../src/core/paths.js';
import type { RuntimeState, TickEvent } from '../src/core/types.js';
import { appendDialogueMessage, loadDialogue } from '../src/storage/dialogue-store.js';
import { appendEvent } from '../src/storage/event-log.js';
import { loadState, saveState } from '../src/storage/state-store.js';

async function createTempRoot(): Promise<string> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-daily-compression-integration-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');
  return rootDir;
}

function createState(overrides: Partial<RuntimeState> = {}): RuntimeState {
  return {
    lastTickAt: '2026-03-28T00:00:00.000Z',
    tickCount: 1,
    activeTopic: 'sensor-driven context runtime',
    recentNodes: [],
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
    content: 'visible turn for retained fragment integration proof',
    createdAt: '2026-03-28T00:59:00.000Z',
  });
}

test('daily compression output can later surface through memory-fragment for the same session', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));
  await seedSession(rootDir, 'alpha');

  const compression = await runDailyCompression('alpha', { rootDir, now: new Date('2026-03-28T01:00:00.000Z') });
  assert.equal(compression.written, true);

  const paths = getRuntimePaths('alpha', { rootDir });
  const [state, dialogue] = await Promise.all([loadState(paths), loadDialogue(paths)]);
  const event = await runTickForSession({
    paths,
    state: {
      ...state,
      lastTickAt: '2026-03-28T01:30:00.000Z',
      recentNodes: [],
      recentSensorRuns: [],
    },
    dialogue,
    now: new Date('2026-03-28T02:40:00.000Z'),
  });

  const fragmentStimulus = event.stimuli.find((stimulus) => stimulus.nodeId === 'memory-fragment');
  assert.ok(fragmentStimulus, 'expected retained daily digest content to surface through memory-fragment');
  assert.match(fragmentStimulus?.rawValue ?? '', /sensor-driven context runtime|retained fragment/i);
});

test('memory-fragment does not read another session\'s daily digest', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));
  await seedSession(rootDir, 'beta');
  await runDailyCompression('beta', { rootDir, now: new Date('2026-03-28T01:00:00.000Z') });

  const alphaPaths = getRuntimePaths('alpha', { rootDir });
  const alphaState = createState();
  await saveState(alphaPaths, alphaState);

  const event = await runTickForSession({
    paths: alphaPaths,
    state: {
      ...alphaState,
      lastTickAt: '2026-03-28T01:30:00.000Z',
    },
    dialogue: [],
    now: new Date('2026-03-28T02:40:00.000Z'),
  });

  assert.ok(!event.stimuli.some((stimulus) => stimulus.nodeId === 'memory-fragment'));
});
