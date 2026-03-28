import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runTickForSession } from '../src/core/loop.js';
import { getRuntimePaths } from '../src/core/paths.js';
import { memoryFragmentSensor } from '../src/sensors/memory-fragment.sensor.js';
import type { DialogueMessage, RuntimeContext, RuntimeState } from '../src/core/types.js';
import { writeDailyDigest } from '../src/storage/daily-memory-store.js';
import { loadState, saveState } from '../src/storage/state-store.js';

async function createTempRoot(memoryFiles: Record<string, string> = {}): Promise<string> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-memory-fragment-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');

  for (const [name, content] of Object.entries(memoryFiles)) {
    await writeFile(path.join(rootDir, 'data', 'memories', name), content, 'utf8');
  }

  return rootDir;
}

function createState(overrides: Partial<RuntimeState> = {}): RuntimeState {
  return {
    lastTickAt: '2026-03-28T00:00:00.000Z',
    tickCount: 0,
    activeTopic: 'sensor-driven context runtime',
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

function createContext(rootDir: string, stateOverrides: Partial<RuntimeState> = {}, dialogue: DialogueMessage[] = []): RuntimeContext {
  return {
    now: new Date('2026-03-28T00:02:00.000Z'),
    paths: getRuntimePaths('memory-fragment-test', { rootDir }),
    state: createState(stateOverrides),
    dialogue,
  };
}

test('memoryFragmentSensor returns null when the memory directory has no usable fragments', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const result = await memoryFragmentSensor.get(createContext(rootDir));
  assert.equal(result, null);
});

test('memoryFragmentSensor clamps long matching fragments to the documented output bound', async (t) => {
  const rootDir = await createTempRoot({
    'long.md': '- sensor-driven context runtime keeps one bounded fragment in play even when the source sentence becomes extremely long and keeps adding more clauses about signals, loops, cadence, and memory residue than the runtime should ever expose in one emitted stimulus line for inspection.\n',
  });
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const result = await memoryFragmentSensor.get(createContext(rootDir));
  assert.ok(result, 'expected a bounded memory fragment');
  assert.equal(result?.sensorId, 'memory-fragment');
  assert.ok((result?.value.length ?? 0) <= 140, 'expected the raw fragment to stay within 140 characters');
  assert.ok(!(result?.value.includes('\n') ?? false), 'expected a single-line fragment');
});

test('memoryFragmentSensor can reuse a session daily digest when no global memory file exists', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('memory-fragment-test', { rootDir });
  await writeDailyDigest(
    paths,
    '2026-03-28',
    '# Daily compression — 2026-03-28\n\n- active topic: sensor-driven context runtime\n- notable stimuli: memory-fragment: retained residue still matters\n',
  );

  const result = await memoryFragmentSensor.get(createContext(rootDir));
  assert.ok(result, 'expected retained daily residue to become a memory fragment candidate');
  assert.match(result?.value ?? '', /sensor-driven context runtime|retained residue/i);
});

test('runTickForSession can emit memory-fragment as a medium-tier stimulus when local memory matches the active topic', async (t) => {
  const rootDir = await createTempRoot({
    'topic.md': '- sensor-driven context runtime benefits from one memory fragment when the active topic starts to narrow too early.\n',
    'other.md': '- unrelated grocery reminder that should not outrank the topic match.\n',
  });
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('memory-fragment-session', { rootDir });
  const state = createState();
  await saveState(paths, state);

  const event = await runTickForSession({
    paths,
    state,
    dialogue: [],
    now: new Date('2026-03-28T00:02:00.000Z'),
  });
  const storedState = await loadState(paths);
  const fragmentStimulus = event.stimuli.find((stimulus) => stimulus.nodeId === 'memory-fragment');

  assert.ok(fragmentStimulus, 'expected the tick to emit a memory-fragment stimulus');
  assert.equal(fragmentStimulus?.sensorId, 'memory-fragment');
  assert.equal(fragmentStimulus?.costTier, 'medium');
  assert.match(fragmentStimulus?.stimulus ?? '', /^기억의 파편: /);
  assert.ok((fragmentStimulus?.rawValue.length ?? 0) <= 140);
  assert.ok(event.chosenNodeIds.includes('memory-fragment'));
  assert.ok(storedState.recentNodes.includes('memory-fragment'));
  assert.ok(storedState.recentSensorRuns.some((record) => record.sensorId === 'memory-fragment'));
});
