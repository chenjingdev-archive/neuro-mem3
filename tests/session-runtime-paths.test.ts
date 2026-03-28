import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getRuntimePaths } from '../src/core/paths.js';
import type { RuntimeState, TickEvent } from '../src/core/types.js';
import { appendDialogueMessage, loadDialogue } from '../src/storage/dialogue-store.js';
import { appendEvent, readRecentEvents } from '../src/storage/event-log.js';
import { loadState, saveState } from '../src/storage/state-store.js';

async function createTempRoot(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'neuro-mem-session-runtime-paths-'));
}

function createState(overrides: Partial<RuntimeState> = {}): RuntimeState {
  return {
    lastTickAt: null,
    tickCount: 1,
    activeTopic: 'session-path-test',
    recentNodes: [],
    recentSensorRuns: [],
    workspaceSnapshot: {
      changedFiles: [],
      untrackedFiles: [],
      lastObservedAt: null,
    },
    selfState: {
      verbosityTrend: 'stable',
      repetitionLevel: 'low',
      externalStimulusDebt: 'low',
    },
    ...overrides,
  };
}

function createEvent(state: RuntimeState): TickEvent {
  return {
    type: 'tick',
    at: '2026-03-28T00:00:00.000Z',
    chosenNodeIds: ['silence'],
    stimuli: [],
    reflection: 'session bootstrap proof',
    question: null,
    state,
  };
}

test('getRuntimePaths rejects blank and unsafe session IDs', () => {
  for (const sessionId of ['', '   ', '../escape', '..\\escape', 'alpha/beta']) {
    assert.throws(() => getRuntimePaths(sessionId), /sessionId|session path/i, `expected ${JSON.stringify(sessionId)} to be rejected`);
  }
});

test('getRuntimePaths isolates mutable artifacts while keeping shared assets global', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const alphaPaths = getRuntimePaths('alpha_1', { rootDir });
  const betaPaths = getRuntimePaths('beta-2', { rootDir });

  assert.notEqual(alphaPaths.sessionDir, betaPaths.sessionDir);
  assert.notEqual(alphaPaths.stateFile, betaPaths.stateFile);
  assert.notEqual(alphaPaths.eventsFile, betaPaths.eventsFile);
  assert.notEqual(alphaPaths.dialogueFile, betaPaths.dialogueFile);
  assert.equal(alphaPaths.wordsFile, betaPaths.wordsFile);
  assert.equal(alphaPaths.memoriesDir, betaPaths.memoriesDir);
  assert.match(alphaPaths.stateFile, /data[\\/]sessions[\\/]alpha_1[\\/]state\.json$/);
  assert.match(betaPaths.eventsFile, /data[\\/]sessions[\\/]beta-2[\\/]events\.jsonl$/);
});

test('state, event, and dialogue writers bootstrap missing session directories', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('bootstrap', { rootDir });
  await assert.rejects(access(paths.sessionDir));

  const state = createState();
  await saveState(paths, state);
  await appendEvent(paths, createEvent(state));
  await appendDialogueMessage(paths, {
    role: 'user',
    content: 'hello session bootstrap',
    createdAt: '2026-03-28T00:00:00.000Z',
  });

  const storedState = await loadState(paths);
  const storedEvents = await readRecentEvents(paths, 5);
  const storedDialogue = await loadDialogue(paths);

  assert.equal(storedState.activeTopic, 'session-path-test');
  assert.equal(storedEvents.length, 1);
  assert.equal(storedDialogue.length, 1);
  assert.equal(storedDialogue[0]?.content, 'hello session bootstrap');
  await access(paths.sessionDir);
  await access(paths.stateFile);
  await access(paths.eventsFile);
  await access(paths.dialogueFile);
  await assert.rejects(access(path.join(rootDir, 'data', 'state.json')));
  await assert.rejects(access(path.join(rootDir, 'data', 'events.jsonl')));
  await assert.rejects(access(path.join(rootDir, 'data', 'dialogue.jsonl')));
});
